import { useEffect, useState } from "react";

/** Whether `ms` have passed since `waiting` began. Waits from the first render by default. */
export const useAfter = (ms: number, waiting = true): boolean => {
  const [due, setDue] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setDue(true), ms);
    return () => {
      clearTimeout(timer);
      setDue(false);
    };
  }, [ms, waiting]);
  return due && waiting;
};
