import { ApiException } from "./api.exception";
import type { LastStaffChangeDto } from "./last-staff-change.dto";

/** 409: a staff action was based on values that have changed since the page showed them. */
export class ChangedSinceShownException extends ApiException<"CHANGED_SINCE_SHOWN"> {
  constructor(readonly lastChange: LastStaffChangeDto | null) {
    super("CHANGED_SINCE_SHOWN");
  }
}
