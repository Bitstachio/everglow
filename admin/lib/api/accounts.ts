import "server-only";
import { z } from "zod";
import { apiGet } from "@/lib/api/client";
import type {
  AccountLookupControllerListEventsData as ListAccountEvents,
  AccountLookupControllerOpenData as GetAccount,
  AccountLookupControllerSearchData as SearchAccounts,
} from "@/lib/api/generated";
import {
  zAccessLevel,
  zAccountDetailResponseDto,
  zAccountEventDto,
  zAccountEventListResponseDto,
  zAccountListResponseDto,
  zEventStatus,
  zGalleryState,
} from "@/lib/api/generated/zod.gen";
import { orUnknown } from "@/lib/api/or-unknown";
import { apiPath } from "@/lib/api/path";

const accountEventPageSchema = zAccountEventListResponseDto.extend({
  items: z.array(
    zAccountEventDto.extend({
      status: orUnknown(zEventStatus),
      galleryState: orUnknown(zGalleryState),
      accessLevel: orUnknown(zAccessLevel),
    }),
  ),
});
const accountSchema = zAccountDetailResponseDto.extend({ events: accountEventPageSchema });

export type AccountPage = z.infer<typeof zAccountListResponseDto>;
export type AccountListItem = AccountPage["items"][number];
export type AccountFilters = NonNullable<SearchAccounts["query"]>;
export type Account = z.infer<typeof accountSchema>;
export type AccountEventPage = z.infer<typeof accountEventPageSchema>;

/** One page of accounts, the newest first. Every call is logged as this person looking at the accounts on it. */
export const listAccounts = (query: AccountFilters): Promise<AccountPage> =>
  apiGet(apiPath<SearchAccounts>({ url: "/api/v2/admin/users", query }), zAccountListResponseDto);

/** One account with the first page of its events. Every call is logged as this person opening it. */
export const getAccount = (userId: string): Promise<Account> =>
  apiGet(apiPath<GetAccount>({ url: "/api/v2/admin/users/{userId}", path: { userId } }), accountSchema);

/** One page of the events an account is in, the last joined first. Logged too. */
export const listAccountEvents = (userId: string, cursor: string | null): Promise<AccountEventPage> =>
  apiGet(
    apiPath<ListAccountEvents>({
      url: "/api/v2/admin/users/{userId}/events",
      path: { userId },
      query: { cursor: cursor ?? undefined },
    }),
    accountEventPageSchema,
  );
