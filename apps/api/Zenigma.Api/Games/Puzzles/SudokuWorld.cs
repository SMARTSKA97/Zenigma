using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Zenigma.Api.Auth;
using Zenigma.Api.Data;
using Zenigma.Api.Infrastructure;
using Zenigma.Api.Leaderboards;

namespace Zenigma.Api.Games.Puzzles;

public static class SudokuWorld
{
    public const string Daily = "sudoku-world-daily";
    public const string Weekly = "sudoku-world-weekly";
    public const string Monthly = "sudoku-world-monthly";

    public static bool IsChallenge(string game) => game is Daily or Weekly or Monthly;

    public static (DateOnly Start, DateOnly End) Window(string game, DateOnly today)
    {
        if (game == Monthly)
        {
            var first = today.AddDays(1 - today.Day);
            return (first, first.AddMonths(1));
        }

        if (game == Weekly)
        {
            var monday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
            return (monday, monday.AddDays(7));
        }

        return (today, today.AddDays(1));
    }

    public static void MapSudokuWorld(this IEndpointRouteBuilder app)
    {
        app.MapGet("/sudoku-world/leaderboard", async (
            string? period, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken ct) =>
        {
            var game = period switch { "daily" => Daily, "weekly" => Weekly, "monthly" => Monthly, _ => "" };
            if (game == "" && period is not (null or "all")) return Results.BadRequest();

            var userId = principal.Identity?.IsAuthenticated == true ? UserIds.Get(principal) : "";
            var (from, _) = Window(game, IstClock.Today(clock.GetUtcNow()));
            var rows = await db.Database.SqlQueryRaw<LeaderRow>(
                $$"""
                WITH totals AS (
                    SELECT a.user_id, COUNT(*) AS levels,
                           SUM(TRUNC(EXTRACT(EPOCH FROM (a.finished_at - a.started_at)) * 1000))::bigint AS elapsed
                    FROM puzzle_attempts a
                    WHERE a.game IN ({0}, {1}, {2}) AND a.status = 'solved'
                      AND ({3} = '' OR (a.game = {3} AND a.puzzle_date = {4}))
                    GROUP BY a.user_id
                ), ranks AS (
                    SELECT *, RANK() OVER (ORDER BY levels DESC, elapsed ASC) AS rank
                    FROM totals
                )
                SELECT r.user_id AS "UserId", {{LeaderboardEndpoints.NameSql}} AS "Name",
                       r.levels AS "Value", r.elapsed AS "Secondary", r.rank AS "Rank"
                FROM ranks r JOIN "AspNetUsers" u ON u."Id" = r.user_id
                WHERE r.rank <= 50 OR r.user_id = {5}
                ORDER BY r.rank, r.user_id
                """, Daily, Weekly, Monthly, game, from, userId).ToListAsync(ct);

            LeaderEntryDto Entry(LeaderRow r) => new(r.Rank, r.Name, r.Value, r.Secondary, r.UserId == userId);
            return Results.Ok(new
            {
                entries = rows.Where(r => r.Rank <= 50).Take(50).Select(Entry),
                me = rows.Where(r => r.UserId == userId).Select(Entry).FirstOrDefault(),
            });
        });
    }
}
