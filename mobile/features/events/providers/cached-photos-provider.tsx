import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useAuth } from "@/context/auth-context";
import { watchCachedPhotos } from "../api/watch-cached-photos";

/**
 * Deletes the pictures of photos that are gone from this phone, wherever in
 * the app the person is. Without anyone signed in it doesn't start, so it can't
 * read the record of someone who left, however long the sign-in check takes.
 */
export const CachedPhotosProvider = () => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const userId = user?.id;
  useEffect(() => (userId ? watchCachedPhotos(queryClient, userId) : undefined), [userId, queryClient]);
  return null;
};
