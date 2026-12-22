import { ApiProperty } from "@nestjs/swagger";

/** How a scheduled job is doing, worst first. */
export const JOB_STATUSES = {
  /** A run was due over half an hour ago, and none has ended since. */
  LATE: "LATE",
  /** The latest run that ended failed. */
  FAILING: "FAILING",
  /** Nothing was recorded yet, for example a daily job on the day it shipped. */
  NOT_SEEN: "NOT_SEEN",
  /** Started, and not ended yet. */
  RUNNING: "RUNNING",
  HEALTHY: "HEALTHY",
  /** Its setting is off in this environment. */
  SWITCHED_OFF: "SWITCHED_OFF",
} as const;

export type JobStatus = (typeof JOB_STATUSES)[keyof typeof JOB_STATUSES];

export class JobHealthDto {
  @ApiProperty({ example: "event.gallery_close", description: "Its lasting name, as in api/docs/alerting.md." })
  job: string;

  @ApiProperty({
    enum: JOB_STATUSES,
    enumName: "JobStatus",
    description:
      "LATE: a run was due more than half an hour ago, and none has ended since. FAILING: the latest run failed. " +
      "NOT_SEEN: nothing recorded yet. SWITCHED_OFF: its setting is off.",
  })
  status: JobStatus;

  @ApiProperty({ example: "0 04 * * *", description: "When it runs, as a cron expression, with or without seconds." })
  cron: string;

  @ApiProperty({ example: "UTC", description: "The time zone the expression is in." })
  timeZone: string;

  @ApiProperty({
    type: String,
    format: "date-time",
    nullable: true,
    description: "The first time it was due after its latest run. Null when nothing is recorded, or it is off.",
  })
  expectedAt: Date | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  lastStartedAt: Date | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  lastSucceededAt: Date | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  lastFailedAt: Date | null;

  @ApiProperty({
    type: "integer",
    nullable: true,
    description: "The longest run of the latest day it ran, in milliseconds.",
  })
  longestMs: number | null;

  @ApiProperty({ type: "integer", description: "Runs that ended in the last 7 days, today included." })
  runsLast7Days: number;

  @ApiProperty({ type: "integer", description: "Those of them that failed." })
  failuresLast7Days: number;
}

/** Push notifications of the last 24 hours, one per phone. */
export class NotificationDeliveriesDto {
  @ApiProperty({ type: "integer", description: "Accepted by Apple or Google." })
  delivered: number;

  @ApiProperty({ type: "integer" })
  failed: number;

  @ApiProperty({ type: "integer", description: "Sent, and not known yet." })
  waiting: number;
}

/** What a job could not finish, and may need a person. */
export class StuckWorkDto {
  @ApiProperty({ type: "integer", description: "Account deletions that used up their tries." })
  accountDeletions: number;

  @ApiProperty({ type: "integer", description: "Copies of reported images that failed and wait for the next try." })
  evidenceCopies: number;

  @ApiProperty({ type: "integer", description: "Notifications of the last 7 days that were given up on." })
  notifications: number;
}

/** Whether the background work is getting done. */
export class AppHealthResponseDto {
  @ApiProperty({ type: String, format: "date-time" })
  checkedAt: Date;

  @ApiProperty({ type: [JobHealthDto], description: "Every scheduled job, worst first, then by name." })
  jobs: JobHealthDto[];

  @ApiProperty({ type: NotificationDeliveriesDto })
  notifications: NotificationDeliveriesDto;

  @ApiProperty({ type: StuckWorkDto })
  stuck: StuckWorkDto;
}
