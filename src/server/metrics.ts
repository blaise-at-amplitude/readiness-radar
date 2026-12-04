const MS_PER_DAY = 86_400_000;

export interface AssignmentRow {
  email: string;
  source: string;
  externalId: string;
  title: string;
  kind: string;
  team: string;
  assignedAt: Date;
  dueAt: Date | null;
  completedAt: Date | null;
}

export type AssignmentStatus = "completed" | "overdue" | "open";

export interface StatsOut {
  assigned: number;
  completed: number;
  overdue: number;
  completion_rate: number | null;
  median_days_to_complete: number | null;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

export function elapsedDays(assignment: AssignmentRow): number | null {
  if (assignment.completedAt === null) return null;
  return round1((assignment.completedAt.getTime() - assignment.assignedAt.getTime()) / MS_PER_DAY);
}

export function statusOf(assignment: AssignmentRow, now: Date): AssignmentStatus {
  if (assignment.completedAt !== null) return "completed";
  if (assignment.dueAt !== null && assignment.dueAt < now) return "overdue";
  return "open";
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export class Stats {
  assigned = 0;
  completed = 0;
  overdue = 0;
  durationsDays: number[] = [];

  add(assignment: AssignmentRow, now: Date): void {
    this.assigned += 1;
    const status = statusOf(assignment, now);
    if (status === "completed") {
      this.completed += 1;
      const days = elapsedDays(assignment);
      if (days !== null) this.durationsDays.push(days);
    } else if (status === "overdue") {
      this.overdue += 1;
    }
  }

  toJSON(): StatsOut {
    return {
      assigned: this.assigned,
      completed: this.completed,
      overdue: this.overdue,
      completion_rate: this.assigned ? Math.round((this.completed / this.assigned) * 1000) / 1000 : null,
      median_days_to_complete: this.durationsDays.length ? round1(median(this.durationsDays)) : null,
    };
  }
}

export function summarize(
  assignments: AssignmentRow[],
  now: Date,
  key: (assignment: AssignmentRow) => string,
): Map<string, Stats> {
  const grouped = new Map<string, Stats>();
  for (const assignment of assignments) {
    const id = key(assignment);
    let stats = grouped.get(id);
    if (!stats) {
      stats = new Stats();
      grouped.set(id, stats);
    }
    stats.add(assignment, now);
  }
  return grouped;
}
