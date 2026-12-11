import type { UsersControllerRemoveMeData } from "@/lib/api/generated";

export type {
  AccountDeletionEventOutcome,
  AccountDeletionPreviewResponseDto,
  BlockedUserResponseDto,
  PasswordChangeTicketResponseDto,
  UpdateUserDto,
  UserDetailsResponseDto,
  UserLimitsResponseDto,
  UserResponseDto,
  UsernameAvailabilityResponseDto,
} from "@/lib/api/generated";

export type { EditDisplayNameValues } from "./hooks/use-edit-display-name-form";

export type DeleteAccountPhotoPolicy = UsersControllerRemoveMeData["query"]["photos"];
