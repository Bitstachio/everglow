/** The shape the generated types give every route. */
type Route = { url: string; path?: Record<string, string>; query?: object };

type Address<R extends Route> = Pick<R, "url"> &
  (R["path"] extends Record<string, string> ? { path: R["path"] } : { path?: never }) &
  (undefined extends R["query"] ? { query?: R["query"] } : { query: R["query"] });

/** Our ids are letters, digits and dashes. A dot or a slash could turn the address into another route's. */
const ID = /^[\w-]+$/;

/** The address of one of the API's routes. The generated type says which ids and filters it takes. */
export const apiPath = <R extends Route>({ url, path, query }: Address<R>): string => {
  const ids: Record<string, string> = path ?? {};
  const pathname = url.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const id = ids[name];
    if (!id || !ID.test(id)) throw new Error(`Not an id: ${name}`);
    return id;
  });

  const params = new URLSearchParams();
  Object.entries(query ?? {}).forEach(([name, value]) => {
    // A filter with more than one value is there once for each.
    if (value !== undefined) [value].flat().forEach((one) => params.append(name, String(one)));
  });
  return params.size ? `${pathname}?${params}` : pathname;
};
