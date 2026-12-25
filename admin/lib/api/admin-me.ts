import "server-only";
import type { z } from "zod";
import { apiGet } from "@/lib/api/client";
import type { PlatformAccountControllerGetMeData as GetMe } from "@/lib/api/generated";
import { zPlatformAccountResponseDto, zPlatformRole } from "@/lib/api/generated/zod.gen";
import { orUnknown } from "@/lib/api/or-unknown";
import { apiPath } from "@/lib/api/path";

/**
 * A role this dashboard doesn't know is still a role: the API lets the person in and decides about every request. What
 * only this dashboard guards, such as the issue tracker, has to refuse UNKNOWN.
 */
const staffSchema = zPlatformAccountResponseDto.extend({ role: orUnknown(zPlatformRole) });

export type Staff = z.infer<typeof staffSchema>;

/** The signed-in person as the API knows them. It refuses anyone without a platform role. */
export const getAdminMe = (): Promise<Staff> => apiGet(apiPath<GetMe>({ url: "/api/v2/admin/me" }), staffSchema);
