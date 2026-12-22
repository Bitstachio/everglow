/**
 * For a query parameter that may be sent once or many times: Express hands
 * over a single string for one, an array for more. Use it in `@Transform`,
 * before `@IsArray()`. Empty values count as not sent.
 */
export const toQueryList = ({ value }: { value: unknown }): string[] | undefined => {
  if (value == null || value === "") return undefined;
  const list = (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === "string" && item.length > 0,
  );
  return list.length > 0 ? list : undefined;
};
