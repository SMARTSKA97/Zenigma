using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Zenigma.Api.Data;
using Zenigma.Api.Games.Puzzles;
using Zenigma.Api.Infrastructure;

namespace Zenigma.Api.Tests;

public class PuzzleFactory : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder builder)
    {
        builder.UseSetting("ConnectionStrings:Default", Environment.GetEnvironmentVariable("ZENIGMA_TEST_DB") ?? "Host=unused");
        builder.UseSetting("Cache:BoardSeconds", "0");
        builder.UseSetting("Jwt:Key", Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(48)));
        builder.UseSetting("Puzzle:MinSolveMs", "0"); // tests do not wait for the "too fast" guard
    }
}

public class PuzzleRulesTests
{
    private static readonly string VectorsDir = Path.Combine(AppContext.BaseDirectory, "vectors", "puzzles");

    public static IEnumerable<object[]> Cases()
    {
        foreach (var game in PuzzleRules.Games)
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(VectorsDir, $"{game}.json")));
            foreach (var c in doc.RootElement.EnumerateArray())
            {
                yield return [game, c.GetProperty("name").GetString()!, c.GetProperty("puzzle").GetRawText(), c.GetProperty("solution").GetRawText(), c.GetProperty("valid").GetBoolean()];
            }
        }
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void Matches_the_shared_vectors(string game, string name, string puzzle, string solution, bool valid)
    {
        using var p = JsonDocument.Parse(puzzle);
        using var s = JsonDocument.Parse(solution);
        Assert.True(valid == PuzzleRules.Verify(game, p.RootElement, s.RootElement), $"{game}: {name}");
    }

    [Fact]
    public void Every_shipped_level_set_is_complete()
    {
        var levels = new PracticeLevels();
        foreach (var track in PuzzleRules.Tracks)
        {
            var count = levels.Count(track);
            Assert.True(count >= 200, track);
            Assert.NotNull(levels.Get(track, 1));
            Assert.NotNull(levels.Get(track, count));          // the last pack loads too
            Assert.Null(levels.Get(track, count + 1));
        }
    }

    [Fact]
    public void Shipped_levels_accept_their_known_solutions()
    {
        var levels = new PracticeLevels();
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(VectorsDir, "practice-levels.json")));
        foreach (var c in doc.RootElement.EnumerateArray())
        {
            var game = c.GetProperty("game").GetString()!;
            var track = c.GetProperty("track").GetString()!;
            var level = c.GetProperty("level").GetInt32();
            Assert.True(PuzzleRules.Verify(game, levels.Get(track, level)!.Value, c.GetProperty("solution")), $"{track} level {level}");
        }
    }

    [Fact]
    public void Garbage_is_a_wrong_answer_not_a_crash()
    {
        using var puzzle = JsonDocument.Parse("""{"size":5,"regions":[1]}""");
        using var solution = JsonDocument.Parse("""{"x":1}""");
        Assert.False(PuzzleRules.Verify("queens", puzzle.RootElement, solution.RootElement));
        Assert.False(PuzzleRules.Verify("nonsense", puzzle.RootElement, solution.RootElement));
    }
}

public class PuzzleTests : IClassFixture<PuzzleFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly string Password = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(12));
    private static readonly string VectorsDir = Path.Combine(AppContext.BaseDirectory, "vectors", "puzzles");
    private readonly PuzzleFactory _factory;

    public PuzzleTests(PuzzleFactory factory) => _factory = factory;

    private static (JsonElement puzzle, JsonElement solution) ValidVector(string game, string? name = null)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(VectorsDir, $"{game}.json")));
        var c = doc.RootElement.EnumerateArray().First(x => x.GetProperty("valid").GetBoolean() && (name is null || x.GetProperty("name").GetString() == name));
        return (c.GetProperty("puzzle").Clone(), c.GetProperty("solution").Clone());
    }

    private async Task SeedTodayAsync(string game, JsonElement puzzle)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var (today, _) = SudokuWorld.Window(game, IstClock.Today(DateTimeOffset.UtcNow));
        var json = puzzle.GetRawText();
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"INSERT INTO daily_puzzles (game, puzzle_date, puzzle) VALUES ({game}, {today}, {json}::jsonb) ON CONFLICT (game, puzzle_date) DO UPDATE SET puzzle = EXCLUDED.puzzle");
        // Start every test from a clean board for this game and day, so ranks are predictable.
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM puzzle_attempts WHERE game = {game} AND puzzle_date = {today}");
    }

    private async Task<(HttpClient client, Guid device)> SignUpAsync(string? displayName = null)
    {
        var client = _factory.CreateClient();
        var device = Guid.NewGuid();
        var response = await client.PostAsJsonAsync("/auth/register", new { email = $"{Guid.NewGuid():N}@example.com", password = Password, deviceId = device, displayName });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(Json);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", body.GetProperty("accessToken").GetString());
        return (client, device);
    }

    [DbFact]
    public async Task World_challenges_have_their_own_windows_and_rankings()
    {
        var (weeklyPuzzle, weeklySolution) = ValidVector(PuzzleRules.Sudoku, "9x9 toroidal valid");
        var (monthlyPuzzle, monthlySolution) = ValidVector(PuzzleRules.Sudoku, "9x9 pinocchio valid");
        await SeedTodayAsync(SudokuWorld.Weekly, weeklyPuzzle);
        await SeedTodayAsync(SudokuWorld.Monthly, monthlyPuzzle);
        var (player, deviceId) = await SignUpAsync("World Solver");
        var (rival, rivalDevice) = await SignUpAsync("Fast Solver");
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        async Task Solve(HttpClient client, Guid device, string game, string rule, JsonElement solution, int seconds, int rank)
        {
            var root = $"/daily/{game}";
            var state = await client.GetFromJsonAsync<JsonElement>($"{root}?deviceId={device}", Json);
            var date = state.GetProperty("date").GetString();
            var (from, to) = SudokuWorld.Window(game, IstClock.Today(DateTimeOffset.UtcNow));
            Assert.Equal(from.ToString("yyyy-MM-dd"), date);
            Assert.Equal(rule, state.GetProperty("variant").GetString());
            Assert.Equal(to, IstClock.Today(state.GetProperty("nextRolloverUtc").GetDateTimeOffset()));
            Assert.Equal(JsonValueKind.Null, state.GetProperty("attempt").ValueKind);

            var start = await client.PostAsJsonAsync($"{root}/start", new { deviceId = device, date });
            Assert.Equal(HttpStatusCode.OK, start.StatusCode);
            var expired = await client.PostAsJsonAsync($"{root}/submit", new { deviceId = device, solution, date = from.AddDays(-1).ToString("yyyy-MM-dd") });
            Assert.Equal(HttpStatusCode.Conflict, expired.StatusCode);
            Assert.Equal("challenge-expired", (await expired.Content.ReadFromJsonAsync<JsonElement>(Json)).GetProperty("error").GetString());

            await db.PuzzleAttempts.Where(a => a.Game == game && a.PuzzleDate == from && a.DeviceId == device)
                .ExecuteUpdateAsync(set => set.SetProperty(a => a.StartedAt, DateTimeOffset.UtcNow.AddSeconds(-seconds)));
            var done = await client.PostAsJsonAsync($"{root}/submit", new { deviceId = device, solution, date });
            Assert.Equal(HttpStatusCode.OK, done.StatusCode);
            Assert.Equal(rank, (await done.Content.ReadFromJsonAsync<JsonElement>(Json)).GetProperty("attempt").GetProperty("rank").GetInt32());
        }

        await Solve(player, deviceId, SudokuWorld.Weekly, "toroidal", weeklySolution, 90, 1);
        await Solve(player, deviceId, SudokuWorld.Monthly, "pinocchio", monthlySolution, 90, 1);
        await Solve(rival, rivalDevice, SudokuWorld.Weekly, "toroidal", weeklySolution, 10, 1);

        var overall = await player.GetFromJsonAsync<JsonElement>("/sudoku-world/leaderboard?period=all", Json);
        var me = overall.GetProperty("me");
        Assert.Equal(1, me.GetProperty("rank").GetInt32());
        Assert.Equal(2, me.GetProperty("value").GetInt32());
        Assert.True(me.GetProperty("secondary").GetInt64() >= 0);

        var weekly = await _factory.CreateClient().GetFromJsonAsync<JsonElement>("/sudoku-world/leaderboard?period=weekly", Json);
        var leader = weekly.GetProperty("entries")[0];
        Assert.Equal("Fast Solver", leader.GetProperty("name").GetString());
        Assert.Equal(1, leader.GetProperty("value").GetInt32());
        Assert.Equal(JsonValueKind.Null, weekly.GetProperty("me").ValueKind);
    }

    [DbFact]
    public async Task Plays_a_daily_puzzle_and_appears_on_the_leaderboard()
    {
        var (puzzle, solution) = ValidVector("queens");
        await SeedTodayAsync("queens", puzzle);
        var (client, device) = await SignUpAsync("Ada");

        var before = await client.GetFromJsonAsync<JsonElement>($"/daily/queens?deviceId={device}", Json);
        Assert.Equal(JsonValueKind.Null, before.GetProperty("attempt").ValueKind);

        var started = await (await client.PostAsJsonAsync("/daily/queens/start", new { deviceId = device })).Content.ReadFromJsonAsync<JsonElement>(Json);
        Assert.Equal("playing", started.GetProperty("attempt").GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Object, started.GetProperty("attempt").GetProperty("puzzle").ValueKind);

        var wrong = await client.PostAsJsonAsync("/daily/queens/submit", new { deviceId = device, solution = new[] { 0, 0, 0, 0, 0 } });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, wrong.StatusCode);

        var done = await client.PostAsJsonAsync("/daily/queens/submit", new { deviceId = device, solution });
        Assert.Equal(HttpStatusCode.OK, done.StatusCode);
        var result = (await done.Content.ReadFromJsonAsync<JsonElement>(Json)).GetProperty("attempt");
        Assert.Equal("solved", result.GetProperty("status").GetString());
        Assert.Equal(1, result.GetProperty("rank").GetInt32());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("puzzle").ValueKind);

        // Single use.
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync("/daily/queens/start", new { deviceId = device })).StatusCode);

        // Public board, with this player marked.
        var board = await client.GetFromJsonAsync<JsonElement>("/leaderboards/queens?kind=daily&period=today", Json);
        var first = board.GetProperty("entries")[0];
        Assert.Equal("Ada", first.GetProperty("name").GetString());
        Assert.True(first.GetProperty("isMe").GetBoolean());
        Assert.Equal(JsonValueKind.Object, board.GetProperty("me").ValueKind);

        var anonymous = await _factory.CreateClient().GetFromJsonAsync<JsonElement>("/leaderboards/queens?kind=daily&period=today", Json);
        Assert.False(anonymous.GetProperty("entries")[0].GetProperty("isMe").GetBoolean());
        Assert.Equal(JsonValueKind.Null, anonymous.GetProperty("me").ValueKind);

        // The Daily tab reflects it.
        var hub = await client.GetFromJsonAsync<JsonElement>("/daily", Json);
        var queens = hub.GetProperty("games").EnumerateArray().First(g => g.GetProperty("game").GetString() == "queens");
        Assert.Equal("solved", queens.GetProperty("status").GetString());
    }

    [DbFact]
    public async Task The_puzzle_goes_only_to_the_device_that_is_playing()
    {
        var (puzzle, _) = ValidVector("tango");
        await SeedTodayAsync("tango", puzzle);
        var (client, device) = await SignUpAsync();
        await client.PostAsJsonAsync("/daily/tango/start", new { deviceId = device });

        var other = Guid.NewGuid();
        var seenElsewhere = await client.GetFromJsonAsync<JsonElement>($"/daily/tango?deviceId={other}", Json);
        Assert.Equal(JsonValueKind.Null, seenElsewhere.GetProperty("attempt").GetProperty("puzzle").ValueKind);
        Assert.False(seenElsewhere.GetProperty("attempt").GetProperty("activeOnThisDevice").GetBoolean());

        // A second device cannot take over while the first is active.
        var clash = await client.PostAsJsonAsync("/daily/tango/start", new { deviceId = other });
        Assert.Equal(HttpStatusCode.Conflict, clash.StatusCode);
    }

    [DbFact]
    public async Task Hints_sent_with_the_result_are_recorded_and_do_not_change_the_time()
    {
        var (puzzle, solution) = ValidVector("queens");
        await SeedTodayAsync("queens", puzzle);
        var (client, device) = await SignUpAsync("Hinter");
        await client.PostAsJsonAsync("/daily/queens/start", new { deviceId = device });

        var done = await client.PostAsJsonAsync("/daily/queens/submit", new { deviceId = device, solution, hints = 2 });
        var result = (await done.Content.ReadFromJsonAsync<JsonElement>(Json)).GetProperty("attempt");
        Assert.Equal(2, result.GetProperty("hints").GetInt32());
        Assert.True(result.GetProperty("elapsedMs").GetInt32() < 30_000);
    }

    [DbFact]
    public async Task Faster_solves_rank_higher()
    {
        var (puzzle, solution) = ValidVector("sudoku");
        await SeedTodayAsync("sudoku", puzzle);
        var (a, deviceA) = await SignUpAsync("Quick");
        var (b, deviceB) = await SignUpAsync("Slow");
        await a.PostAsJsonAsync("/daily/sudoku/start", new { deviceId = deviceA });
        await a.PostAsJsonAsync("/daily/sudoku/submit", new { deviceId = deviceA, solution });
        await b.PostAsJsonAsync("/daily/sudoku/start", new { deviceId = deviceB });
        await Task.Delay(600);
        await b.PostAsJsonAsync("/daily/sudoku/submit", new { deviceId = deviceB, solution });

        var board = await a.GetFromJsonAsync<JsonElement>("/leaderboards/sudoku?kind=daily&period=today", Json);
        var names = board.GetProperty("entries").EnumerateArray().Select(e => e.GetProperty("name").GetString()).ToList();
        Assert.True(names.IndexOf("Quick") < names.IndexOf("Slow"));
    }

    [DbFact]
    public async Task Stats_count_a_solved_daily_and_start_a_streak()
    {
        var (puzzle, solution) = ValidVector("queens");
        await SeedTodayAsync("queens", puzzle);
        var (client, device) = await SignUpAsync("Streaker");
        await client.PostAsJsonAsync("/daily/queens/start", new { deviceId = device });
        await client.PostAsJsonAsync("/daily/queens/submit", new { deviceId = device, solution });

        var stats = await client.GetFromJsonAsync<JsonElement>("/stats", Json);
        var queens = stats.GetProperty("games").EnumerateArray().First(g => g.GetProperty("game").GetString() == "queens");
        Assert.Equal(1, queens.GetProperty("solved").GetInt32());
        Assert.Equal(1, queens.GetProperty("current").GetInt32());
        Assert.Equal(1, queens.GetProperty("recent").GetArrayLength());
        Assert.Equal(0, stats.GetProperty("rewards").GetProperty("freezes").GetInt32());
    }

    [DbFact]
    public async Task Stats_need_a_signed_in_player()
    {
        var response = await _factory.CreateClient().GetAsync("/stats");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [DbFact]
    public async Task Practice_solves_count_only_when_the_solution_is_real()
    {
        var (client, device) = await SignUpAsync("Grinder");
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(VectorsDir, "practice-levels.json")));
        var known = doc.RootElement.EnumerateArray().First(c => c.GetProperty("track").GetString() == "queens-classic-easy" && c.GetProperty("level").GetInt32() == 1);

        var mini = doc.RootElement.EnumerateArray().First(c => c.GetProperty("track").GetString() == "sudoku-mini-easy" && c.GetProperty("level").GetInt32() == 1);

        object Solved(JsonElement solution, int level) => new
        {
            id = Guid.NewGuid(),
            kind = "puzzle.practice.solved",
            payload = new { game = "queens", variant = "classic-easy", level, solution, elapsedMs = 40_000 },
            clientCreatedAt = DateTimeOffset.UtcNow,
        };

        var push = await client.PostAsJsonAsync("/sync/push", new
        {
            deviceId = device,
            events = new[]
            {
                Solved(known.GetProperty("solution"), 1),
                Solved(known.GetProperty("solution"), 1),   // the same level again: counted once
                Solved(known.GetProperty("solution"), 2),   // right shape, wrong level: not a solution of level 2
                new
                {
                    id = Guid.NewGuid(),
                    kind = "puzzle.practice.solved",
                    payload = new { game = "sudoku", variant = "mini-easy", level = 1, solution = mini.GetProperty("solution"), elapsedMs = 90_000 },
                    clientCreatedAt = DateTimeOffset.UtcNow,
                },
                new
                {
                    id = Guid.NewGuid(),
                    kind = "puzzle.practice.solved",
                    payload = new { game = "sudoku", variant = "classic-easy", level = 1, solution = mini.GetProperty("solution"), elapsedMs = 90_000 },   // a mini solution is not a classic one
                    clientCreatedAt = DateTimeOffset.UtcNow,
                },
                new
                {
                    id = Guid.NewGuid(),
                    kind = "wordguess.finished",
                    payload = new { mode = "practice", answer = "crane", guesses = new[] { "slate", "crane" }, status = "won", hard = false },
                    clientCreatedAt = DateTimeOffset.UtcNow,
                },
            },
        });
        Assert.Equal(HttpStatusCode.OK, push.StatusCode);

        var progress = await client.GetFromJsonAsync<JsonElement>("/practice/progress", Json);
        var solves = progress.GetProperty("solves").EnumerateArray().ToList();
        Assert.Contains(solves, s => s.GetProperty("game").GetString() == "queens" && s.GetProperty("variant").GetString() == "classic-easy" && s.GetProperty("level").GetInt32() == 1);
        Assert.DoesNotContain(solves, s => s.GetProperty("level").GetInt32() == 2 && s.GetProperty("game").GetString() == "queens");

        var queens = await client.GetFromJsonAsync<JsonElement>("/leaderboards/queens?kind=practice&period=all", Json);
        var mine = queens.GetProperty("entries").EnumerateArray().First(e => e.GetProperty("isMe").GetBoolean());
        Assert.Equal(1, mine.GetProperty("value").GetInt64());

        var sudoku = await client.GetFromJsonAsync<JsonElement>("/leaderboards/sudoku?kind=practice&period=all", Json);
        Assert.Equal(1, sudoku.GetProperty("me").GetProperty("value").GetInt64());

        var words = await client.GetFromJsonAsync<JsonElement>("/leaderboards/word-guess?kind=practice&period=week", Json);
        Assert.Equal(1, words.GetProperty("me").GetProperty("value").GetInt64());
    }

    [DbFact]
    public async Task Community_counts_are_public_and_anonymous()
    {
        await SignUpAsync("Counted");
        var anonymous = _factory.CreateClient();
        var counts = await anonymous.GetFromJsonAsync<JsonElement>("/public/community", Json);
        Assert.True(counts.GetProperty("players").GetInt32() >= 1);
        Assert.True(counts.GetProperty("activeToday").GetInt32() >= 1);
        Assert.True(counts.GetProperty("activeWeek").GetInt32() >= counts.GetProperty("activeToday").GetInt32());
    }

    [DbFact]
    public async Task Leaderboard_requests_are_validated()
    {
        var client = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/leaderboards/chess")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/leaderboards/queens?kind=practice&period=today")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/leaderboards/tango?kind=daily&period=all")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/daily")).StatusCode);
    }

    [DbFact]
    public async Task Circles_are_private_boards_joined_with_a_code()
    {
        var (puzzle, solution) = ValidVector("queens");
        await SeedTodayAsync("queens", puzzle);
        var (ada, deviceA) = await SignUpAsync("CircleAda");
        var (bob, deviceB) = await SignUpAsync("CircleBob");
        var (eve, deviceE) = await SignUpAsync("CircleEve");
        foreach (var (c, d) in new[] { (ada, deviceA), (bob, deviceB), (eve, deviceE) })
        {
            await c.PostAsJsonAsync("/daily/queens/start", new { deviceId = d });
            await c.PostAsJsonAsync("/daily/queens/submit", new { deviceId = d, solution });
        }

        Assert.Equal(HttpStatusCode.BadRequest, (await ada.PostAsJsonAsync("/circles", new { name = " " })).StatusCode);
        var made = await (await ada.PostAsJsonAsync("/circles", new { name = "  Office   crew " })).Content.ReadFromJsonAsync<JsonElement>(Json);
        Assert.Equal("Office crew", made.GetProperty("name").GetString());
        var code = made.GetProperty("code").GetString()!;
        var id = made.GetProperty("id").GetGuid();
        Assert.Equal(6, code.Length);

        Assert.Equal(HttpStatusCode.NotFound, (await bob.PostAsJsonAsync("/circles/join", new { code = "ZZZZZZ" })).StatusCode);
        var joined = await bob.PostAsJsonAsync("/circles/join", new { code = code.ToLowerInvariant() });
        Assert.Equal(HttpStatusCode.OK, joined.StatusCode);
        // Joining twice changes nothing.
        var again = await (await bob.PostAsJsonAsync("/circles/join", new { code })).Content.ReadFromJsonAsync<JsonElement>(Json);
        Assert.Equal(2, again.GetProperty("members").GetInt32());

        var board = await ada.GetFromJsonAsync<JsonElement>($"/leaderboards/queens?kind=daily&period=today&circle={id}", Json);
        var names = board.GetProperty("entries").EnumerateArray().Select(e => e.GetProperty("name").GetString()).ToList();
        Assert.Contains("CircleAda", names);
        Assert.Contains("CircleBob", names);
        Assert.DoesNotContain("CircleEve", names);

        // "Who played today": Ada sees Bob (a friend who solved one), never herself or Eve.
        var today = await ada.GetFromJsonAsync<JsonElement[]>("/circles/today", Json);
        var friends = today!.Single().GetProperty("friends").EnumerateArray().ToList();
        Assert.Equal("CircleBob", friends.Single().GetProperty("name").GetString());
        Assert.Equal(1, friends.Single().GetProperty("solved").GetInt32());

        // The month's season table: Ada has solved a daily this month, so she is on the podium of her circle.
        var seasons = await ada.GetFromJsonAsync<JsonElement>("/circles/seasons", Json);
        var podium = seasons.GetProperty("current").GetProperty("circles").EnumerateArray().Single().GetProperty("top").EnumerateArray()
            .Select(e => e.GetProperty("name").GetString()).ToList();
        Assert.Contains("CircleAda", podium);

        // Non-members cannot look inside.
        Assert.Equal(HttpStatusCode.NotFound, (await eve.GetAsync($"/leaderboards/queens?kind=daily&period=today&circle={id}")).StatusCode);

        Assert.Single((await bob.GetFromJsonAsync<JsonElement[]>("/circles", Json))!);
        Assert.Equal(HttpStatusCode.NoContent, (await bob.DeleteAsync($"/circles/{id}")).StatusCode);
        Assert.Empty((await bob.GetFromJsonAsync<JsonElement[]>("/circles", Json))!);
        Assert.Equal(HttpStatusCode.NotFound, (await bob.GetAsync($"/leaderboards/queens?kind=daily&period=today&circle={id}")).StatusCode);
    }

    [Fact]
    public void Circle_names_and_codes_are_tidy()
    {
        Assert.Null(Zenigma.Api.Leaderboards.CircleEndpoints.CleanName("a"));
        Assert.Null(Zenigma.Api.Leaderboards.CircleEndpoints.CleanName(new string('x', 41)));
        Assert.Equal("a b", Zenigma.Api.Leaderboards.CircleEndpoints.CleanName("  a   b "));
        for (var i = 0; i < 200; i++) Assert.Matches("^[2-9A-HJ-NP-Z]{6}$", Zenigma.Api.Leaderboards.CircleEndpoints.NewCode());
    }
}
