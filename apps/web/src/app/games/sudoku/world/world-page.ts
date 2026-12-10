import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../core/auth.service';
import { formatDuration, LeaderEntry } from '../../../core/leaderboard.service';
import { Glyph } from '../../../shared/glyph';
import { kindLink, mapLink } from '../../catalog';
import { PuzzleDailyService, PuzzleDailyState } from '../../puzzle/puzzle-daily.service';
import { sudokuVariant, worldGame, WorldPeriod, WORLD_PERIODS, WORLD_VARIANT_GROUPS } from './world-catalog';

type RankPeriod = 'all' | WorldPeriod;
interface WorldLeaderboard {
  entries: LeaderEntry[];
  me: LeaderEntry | null;
}

@Component({
  selector: 'app-sudoku-world',
  imports: [RouterLink, Glyph],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './world-page.html',
  styleUrl: './world-page.scss',
})
export class SudokuWorldPage {
  private readonly http = inject(HttpClient);
  private readonly api = inject(PuzzleDailyService);
  protected readonly auth = inject(AuthService);
  protected readonly periods = WORLD_PERIODS;
  protected readonly groups = WORLD_VARIANT_GROUPS;
  protected readonly rankings = [{ id: 'all', label: 'Overall' }, ...WORLD_PERIODS] as const;
  protected readonly period = signal<RankPeriod>('all');
  protected readonly board = signal<WorldLeaderboard | null>(null);
  protected readonly showPersonalRank = computed(() => {
    const board = this.board();
    return !!board?.me && !board.entries.some((entry) => entry.isMe);
  });
  protected readonly failed = signal(false);
  protected readonly states = signal<Partial<Record<WorldPeriod, PuzzleDailyState>>>({});
  protected readonly formatTime = formatDuration;
  protected readonly variantName = sudokuVariant;
  private rankRequest = 0;

  constructor() {
    const requested = inject(ActivatedRoute).snapshot.queryParamMap.get('period');
    const matching = WORLD_PERIODS.find(({ id }) => id === requested);
    if (matching) this.period.set(matching.id);
    effect(() => {
      this.auth.signedIn();
      void this.loadRanks(this.period());
    });
    effect((onCleanup) => {
      let current = true;
      onCleanup(() => { current = false; });
      const signedIn = this.auth.signedIn();
      if (!signedIn) {
        this.states.set({});
        return;
      }
      for (const { id } of WORLD_PERIODS) {
        void this.api.state(worldGame(id)).then((state) => {
          if (current) this.states.update((states) => ({ ...states, [id]: state }));
        }).catch(() => undefined);
      }
    });
  }

  protected async loadRanks(period: RankPeriod): Promise<void> {
    const request = ++this.rankRequest;
    this.failed.set(false);
    this.board.set(null);
    try {
      const board = await firstValueFrom(this.http.get<WorldLeaderboard>(`${environment.apiBaseUrl}/sudoku-world/leaderboard`, { params: { period } }));
      if (request === this.rankRequest) this.board.set(board);
    } catch {
      if (request === this.rankRequest) this.failed.set(true);
    }
  }

  protected variantLink(id: string, tiered?: boolean): string[] {
    return tiered ? kindLink('sudoku', id) : mapLink('sudoku', id);
  }
}
