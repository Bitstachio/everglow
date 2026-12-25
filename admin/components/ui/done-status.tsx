/** Says beside its button that something worked, also to a screen reader. It is always there, so that it is heard. */
export const DoneStatus = ({ children }: { children?: string | false | null }) => (
  <span role="status" className="text-[13px] text-green-900 empty:sr-only">
    {children}
  </span>
);
