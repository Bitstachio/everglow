import { useAuth } from "@/context/auth-context";
import { createContext, useContext, useState, type ReactNode } from "react";
import { usernameFromName } from "./lib/username";

type OnboardingDraft = {
  name: string;
  /** Made from the name until the person edits it or picks a free one. */
  username: string;
  acceptedTerms: boolean;
  setName: (name: string) => void;
  setUsername: (username: string) => void;
  setAcceptedTerms: (accepted: boolean) => void;
};

const OnboardingDraftContext = createContext<OnboardingDraft | null>(null);

/** Auth0 fills `name` with the email for email sign-ups; that is no name to sign frames with. */
const nameFromIdentity = (name: string | undefined) => (name && !name.includes("@") ? name : "");

/**
 * What the person has typed across the onboarding steps. The API takes name,
 * username and accepted terms in one request, so the steps share them here
 * until step 2 submits.
 */
export const OnboardingDraftProvider = ({
  children,
  initial,
}: {
  children: ReactNode;
  /** Starting values, for previews in the design kit. */
  initial?: Partial<Pick<OnboardingDraft, "name" | "username" | "acceptedTerms">>;
}) => {
  const { identity } = useAuth();
  const [name, setName] = useState(() => initial?.name ?? nameFromIdentity(identity?.name));
  // Null until the person chooses one: then it no longer changes with the name.
  const [chosenUsername, setUsername] = useState<string | null>(initial?.username ?? null);
  const username = chosenUsername ?? usernameFromName(name);
  const [acceptedTerms, setAcceptedTerms] = useState(initial?.acceptedTerms ?? false);

  return (
    <OnboardingDraftContext.Provider value={{ name, username, acceptedTerms, setName, setUsername, setAcceptedTerms }}>
      {children}
    </OnboardingDraftContext.Provider>
  );
};

export const useOnboardingDraft = (): OnboardingDraft => {
  const draft = useContext(OnboardingDraftContext);
  if (!draft) throw new Error("useOnboardingDraft must be used inside OnboardingDraftProvider");
  return draft;
};
