import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { watchCachedPhotos } from "../api/watch-cached-photos";

/** Deletes the pictures of photos that are gone from this phone, wherever in the app the person is. */
export const CachedPhotosProvider = () => {
  const queryClient = useQueryClient();
  useEffect(() => watchCachedPhotos(queryClient), [queryClient]);
  return null;
};
