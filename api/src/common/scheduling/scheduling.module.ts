import { Module } from "@nestjs/common";
import { JobRunRecorder } from "./job-run.recorder";

/** Keeps track of the scheduled jobs. The jobs themselves live in the module they work for. */
@Module({
  providers: [JobRunRecorder],
})
export class SchedulingModule {}
