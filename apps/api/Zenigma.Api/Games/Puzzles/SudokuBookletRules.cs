using System.Text.Json;

namespace Zenigma.Api.Games.Puzzles;

internal static class SudokuBookletRules
{
    public static readonly string[] Rules =
    [
        "toroidal", "anti-diagonal", "multi-diagonal", "alternating-stripes", "clone", "anti-clone",
        "friends", "enemies", "anti-outside", "maximin", "minimax", "distances", "unordered-distances",
        "next-to-9", "next-to-x", "queen", "disguised-queen",
        "extra-region", "fractal", "divisor-sum-pairs", "transparent-kropki", "creasing", "pinocchio", "number-5-still-alive",
    ];

    public static bool Verify(string rule, JsonElement puzzle, string solution)
    {
        var cells = solution.Select(c => c - '0').ToArray();
        switch (rule)
        {
            case "toroidal":
                return true; // The wrapped regions replace boxes in the common Sudoku verifier.
            case "anti-diagonal":
                return Enumerable.Range(0, 9).Select(i => cells[i * 10]).Distinct().Count() == 3
                    && Enumerable.Range(1, 9).Select(i => cells[i * 8]).Distinct().Count() == 3;
            case "queen":
                return IsQueen(cells, 9);
            case "disguised-queen":
                return Enumerable.Range(1, 9).Count(digit => IsQueen(cells, digit)) == 1;
            case "fractal":
                for (var r = 0; r < 9; r += 3) for (var c = 0; c < 9; c += 3) for (var k = 0; k < 3; k++)
                {
                    if (Enumerable.Range(0, 3).Select(p => (cells[(r + k) * 9 + c + p] - 1) / 3).Distinct().Count() != 3
                        || Enumerable.Range(0, 3).Select(p => (cells[(r + p) * 9 + c + k] - 1) / 3).Distinct().Count() != 3) return false;
                }
                return true;
            case "divisor-sum-pairs":
            case "transparent-kropki":
                foreach (var item in puzzle.GetProperty(rule == "divisor-sum-pairs" ? "divisors" : "dots").EnumerateArray())
                {
                    var pair = item.EnumerateArray().Select(x => x.GetInt32()).ToArray();
                    if (pair.Length != 3 || pair[0] is < 0 or >= 81 || pair[1] is < 0 or >= 81 || pair[2] <= 0) return false;
                    var x = cells[pair[0]];
                    var y = cells[pair[1]];
                    if (rule == "divisor-sum-pairs" ? (x + y) % pair[2] != 0 : Math.Abs(x - y) != 1 && x != 2 * y && y != 2 * x) return false;
                }
                return true;
            case "pinocchio":
            {
                var wrong = 0;
                foreach (var item in puzzle.GetProperty("claimed").EnumerateArray())
                {
                    if (item.GetArrayLength() != 2) return false;
                    var i = item[0].GetInt32();
                    var digit = item[1].GetInt32();
                    if (i is < 0 or >= 81 || digit is < 1 or > 9) return false;
                    if (cells[i] != digit) wrong++;
                }
                return wrong == 1;
            }
            case "friends":
            case "enemies":
            {
                var group = ReadCells(puzzle.GetProperty("marked"), cells);
                return group is { Length: >= 2 } && group.Distinct().Count() == (rule == "friends" ? 1 : group.Length);
            }
            case "multi-diagonal":
            case "alternating-stripes":
            case "creasing":
            case "extra-region":
            case "number-5-still-alive":
                var property = rule switch { "number-5-still-alive" => "hiddenCages", "extra-region" => "extraRegions", _ => "lines" };
                foreach (var item in puzzle.GetProperty(property).EnumerateArray())
                {
                    if (ReadCells(item, cells) is not { Length: >= 2 } line || line.Distinct().Count() != line.Length) return false;
                    if (rule == "extra-region" && line.Length != 9) return false;
                    if (rule == "number-5-still-alive" && line.Sum() % 10 != 5) return false;
                    if (rule is not ("alternating-stripes" or "creasing")) continue;
                    for (var i = 2; i < line.Length; i++)
                        if (((line[i] > line[i - 1]) == (line[i - 1] > line[i - 2])) != (rule == "creasing")) return false;
                }
                return true;
            case "clone":
            case "anti-clone":
                foreach (var pair in puzzle.GetProperty("clones").EnumerateArray())
                {
                    if (pair.GetArrayLength() != 2 || ReadCells(pair[0], cells) is not { Length: >= 2 } a
                        || ReadCells(pair[1], cells) is not { } b || a.Length != b.Length) return false;
                    for (var i = 0; i < a.Length; i++)
                        if (rule == "clone" ? a[i] != b[i] : a[i] + b[i] != 10) return false;
                }
                return true;
            case "anti-outside":
                return VerifyEdges(puzzle.GetProperty("outside"), cells, (line, clue) =>
                    clue.GetString() is { } digits && digits.All(d => d is >= '1' and <= '9' && !line.Take(3).Contains(d - '0')));
            default:
                return VerifyNumericEdges(rule, puzzle.GetProperty("edgeClues"), cells);
        }
    }

    private static int[]? ReadCells(JsonElement item, int[] cells)
    {
        var indices = item.EnumerateArray().Select(x => x.GetInt32()).ToArray();
        return indices.Any(i => i is < 0 or >= 81) ? null : indices.Select(i => cells[i]).ToArray();
    }

    private static bool IsQueen(int[] cells, int digit)
    {
        var down = new HashSet<int>();
        var up = new HashSet<int>();
        for (var r = 0; r < 9; r++)
        {
            var c = Array.IndexOf(cells, digit, r * 9, 9) - r * 9;
            if (!down.Add(r - c) || !up.Add(r + c)) return false;
        }
        return true;
    }

    private static bool VerifyEdges(JsonElement edges, int[] cells, Func<int[], JsonElement, bool> verify)
    {
        if (edges.GetArrayLength() != 4) return false;
        for (var side = 0; side < 4; side++)
        {
            if (edges[side].GetArrayLength() != 9) return false;
            for (var index = 0; index < 9; index++)
            {
                var line = Enumerable.Range(0, 9).Select(offset => cells[side switch
                {
                    0 => offset * 9 + index,
                    1 => index * 9 + 8 - offset,
                    2 => (8 - offset) * 9 + index,
                    _ => index * 9 + offset,
                }]).ToArray();
                if (!verify(line, edges[side][index])) return false;
            }
        }
        return true;
    }

    private static bool VerifyNumericEdges(string rule, JsonElement edges, int[] cells)
    {
        var possible = new HashSet<int>(rule == "next-to-9" ? [9] : Enumerable.Range(1, 9));
        var valid = VerifyEdges(edges, cells, (line, item) =>
        {
            var clue = item.EnumerateArray().Select(value => value.GetInt32()).ToArray();
            if (clue.Length == 0) return true;
            if (rule is "maximin" or "minimax")
            {
                var low = line.Take(3).Min();
                var high = line.Take(3).Max();
                return clue.Length == 1 && clue[0] == (rule == "maximin" ? high - low : high + low);
            }
            if (clue.Length < 2 || clue[0] == clue[1] || clue.Any(d => d is < 1 or > 9)) return false;
            if (rule is "distances" or "unordered-distances")
            {
                var distance = Array.IndexOf(line, clue[1]) - Array.IndexOf(line, clue[0]);
                return clue.Length == 3 && clue[2] == (rule == "distances" ? distance : Math.Abs(distance));
            }
            if (clue.Length != 2) return false;
            var centers = new HashSet<int>();
            for (var i = 1; i < 8; i++)
                if ((line[i - 1] == clue[0] && line[i + 1] == clue[1]) || (line[i - 1] == clue[1] && line[i + 1] == clue[0]))
                    centers.Add(line[i]);
            possible.IntersectWith(centers);
            return possible.Count > 0;
        });
        return valid && (rule != "next-to-x" || possible.Count == 1);
    }
}
