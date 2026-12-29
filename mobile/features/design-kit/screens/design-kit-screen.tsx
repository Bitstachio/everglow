import { CantConnectScreen } from "@/components/cant-connect-screen";
import { LaunchScreen } from "@/components/launch-screen";
import { AppIcon } from "@/components/ui/app-icon";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { PhotoTile } from "@/components/ui/photo-tile";
import { Display, Wordmark } from "@/components/ui/display";
import { EdgePrint, EdgeValue } from "@/components/ui/edge-print";
import { DurationOption } from "@/components/ui/duration-option";
import { FilmGrain } from "@/components/ui/film-grain";
import { FilterButton } from "@/components/ui/filter-button";
import { PhotoCounter } from "@/components/ui/photo-counter";
import { GreasePencil } from "@/components/ui/grease-pencil";
import { IconButton } from "@/components/ui/icon-button";
import { ProfileCard } from "@/components/ui/profile-card";
import { InviteCard } from "@/components/ui/invite-card";
import { ChecklistCard } from "@/components/ui/checklist-card";
import { OptionRow } from "@/components/ui/option-row";
import { PencilNote } from "@/components/ui/pencil-note";
import { PersonActionRow } from "@/components/ui/person-action-row";
import { PersonRow } from "@/components/ui/person-row";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { AddPhotosButton } from "@/components/ui/add-photos-button";
import { DialogCard } from "@/components/ui/dialog-card";
import { Stamp } from "@/components/ui/stamp";
import { colorTokens } from "@/theme/tokens";
import { OnboardingDraftProvider } from "@/features/profile/onboarding-draft";
import OnboardingDetailsScreen from "@/features/profile/screens/onboarding-details-screen";
import { Redirect, useLocalSearchParams } from "expo-router";
import { CaretLeft, CheckCircle, DotsThree, QrCode } from "phosphor-react-native";
import { type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";

/*
 * Development-only gallery of the contact-sheet components, for checking them
 * against the design system on a device. Open everglowmobile://design-kit, or
 * everglowmobile://design-kit?only=<section title> for one section, or
 * ?screen=launch|cant-connect|load-failed|offline for an app-wide screen that
 * is hard to reach.
 * ?screen=onboarding with &name=, &username= and &terms=1 for the onboarding
 * details step already filled in.
 * The copy is sample data, so it is not translated. Photos come from
 * picsum.photos, so gallery samples need a network connection.
 */

const Section = ({ title, only, children }: { title: string; only?: string; children: ReactNode }) =>
  only && only.toLowerCase() !== title.toLowerCase() ? null : (
    <View className="gap-4 border-t border-line pt-4">
      <EdgePrint>{title}</EdgePrint>
      {children}
    </View>
  );

const MARKS = ["ring", "tick", "cross", "underline", "strike"] as const;

const photo = (seed: number) => `https://picsum.photos/seed/everglow${seed}/400/400`;
const PEOPLE = [
  ["Sam Rivera", "Organizer"],
  ["Leila Haddad", "Participant"],
  ["Marcus Bell", "Viewer"],
] as const;

const DesignKitScreen = () => {
  const { only, screen, name, username, terms } = useLocalSearchParams<{
    only?: string;
    screen?: string;
    name?: string;
    username?: string;
    terms?: string;
  }>();
  if (!__DEV__) return <Redirect href="/" />;
  if (screen === "launch") return <LaunchScreen />;
  if (screen === "cant-connect")
    return (
      <CantConnectScreen reason="unreachable" onRetry={() => undefined} isRetrying={false} onSignIn={() => undefined} />
    );
  if (screen === "load-failed" || screen === "offline") {
    return (
      <ScreenState
        state="error"
        title="Couldn’t load this event"
        message="Something went wrong. Try again."
        offline={screen === "offline"}
        onRetry={() => undefined}
        onBack={() => undefined}
      />
    );
  }
  if (screen === "onboarding") {
    return (
      <OnboardingDraftProvider
        key={`${screen}:${name}:${username}:${terms}`}
        initial={{ name, username, acceptedTerms: terms === "1" }}
      >
        <OnboardingDetailsScreen />
      </OnboardingDraftProvider>
    );
  }

  const text = colorTokens.text;

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <ScrollView contentContainerClassName="gap-8 px-5 pb-16 pt-4">
        <View className="flex-row items-center justify-between">
          <IconButton accessibilityLabel="Back">
            <AppIcon icon={CaretLeft} size="sm" color={text} />
          </IconButton>
          <Wordmark />
          <IconButton accessibilityLabel="Scan">
            <AppIcon icon={QrCode} size="sm" color={text} />
          </IconButton>
        </View>

        <Section title="Display" only={only}>
          <Display variant="event">Sam &amp; Jo’s wedding</Display>
          <Display dim="are in use.">Both events</Display>
          <Display variant="roll">Nadia turns 30</Display>
        </Section>

        <Section title="Text and edge print" only={only}>
          <Text className="font-sans text-body text-text">Everyone’s photos land in the same place.</Text>
          <Text className="font-sans text-body text-text-2">A free account runs two events at a time.</Text>
          <EdgePrint>
            <EdgeValue>1.2</EdgeValue> / 3 GB · <EdgeValue>5h 42m</EdgeValue> left · <EdgeValue>24</EdgeValue> people
          </EdgePrint>
          <EdgePrint size="frame-label">144 · Leila</EdgePrint>
          <PencilNote>free on Sat, 14 Nov ↑</PencilNote>
        </Section>

        <Section title="Leaders" only={only}>
          <Button title="Create the event" forward />
          <Button title="Keep them" variant="secondary" />
          <Button title="Cut and remove 148" variant="danger" forward />
          <Button title="Not now" variant="ghost" />
          <Button title="Saving" isLoading />
          <Button title="Create the event" forward disabled />
        </Section>

        <Section title="Icon buttons" only={only}>
          <View className="flex-row gap-3">
            <IconButton accessibilityLabel="Back">
              <AppIcon icon={CaretLeft} size="sm" color={text} />
            </IconButton>
            <IconButton accessibilityLabel="More">
              <AppIcon icon={DotsThree} size="sm" color={text} />
            </IconButton>
            <IconButton dot accessibilityLabel="More, 1 to check">
              <AppIcon icon={DotsThree} size="sm" color={text} />
            </IconButton>
          </View>
          <View className="flex-row items-center gap-2">
            <IconButton shape="box" accessibilityLabel="Select">
              <AppIcon icon={CheckCircle} size="xs" color={text} />
            </IconButton>
            <FilterButton label="On" accessibilityLabel="Filter" onPress={() => {}} />
            <FilterButton active label="On" accessibilityLabel="Filter" onPress={() => {}} />
          </View>
        </Section>

        <Section title="Grease pencil" only={only}>
          <View className="flex-row flex-wrap gap-4">
            {MARKS.map((mark, index) => (
              <View key={mark} className="items-center gap-2">
                <View className="h-16 w-24 items-center justify-center bg-frame-empty">
                  <GreasePencil mark={mark} width={96} height={64} seed={index + 1} drawOn />
                </View>
                <EdgePrint size="frame-label">{mark}</EdgePrint>
              </View>
            ))}
          </View>
        </Section>

        <Section title="Gallery" only={only}>
          <View className="flex-row flex-wrap">
            {[144, 145, 146, 147, 148, 149].map((n, i) => (
              <View key={n} className="w-1/3 p-0.5">
                <PhotoTile
                  uri={photo(n)}
                  number={n}
                  selected={i === 1}
                  isNew={i === 3}
                  accessibilityLabel={`Photo ${n}`}
                />
              </View>
            ))}
          </View>
          <View className="flex-row gap-2">
            {[3, 7, 14, 30].map((days) => (
              <DurationOption
                key={days}
                days={days}
                label="days"
                selected={days === 7}
                accessibilityLabel={`${days} days`}
              />
            ))}
          </View>
          <View className="flex-row items-end justify-around pt-2">
            <AddPhotosButton accessibilityLabel="Add photos" label="Add photos" />
            <AddPhotosButton accessibilityLabel="Add photos" label="Opens Sun" disabled />
          </View>
        </Section>

        <Section title="Counter" only={only}>
          <PhotoCounter count={12} label="Photos in the event" accessibilityLabel="12 photos in the event" />
        </Section>

        <Section title="Paper" only={only}>
          <View className="pb-4">
            <InviteCard
              fields={[
                { label: "Event", value: "Sam & Jo’s wedding" },
                { label: "From", value: "Maya Chen" },
                { label: "Date", value: "Sun, 18 Oct" },
                { label: "Photos until", value: "Tue, 17 Nov" },
              ]}
              options={[
                { label: "Participant", checked: true },
                { label: "Viewer", checked: false },
              ]}
              accessibilityLabel="Invite to Sam and Jo’s wedding"
            />
            <View className="absolute -bottom-2 right-4">
              <Stamp title="Join" subtitle="The event" />
            </View>
          </View>
          <ChecklistCard
            title="Report a photo"
            number="Photo 144"
            options={[
              { key: "spam", label: "Spam or a mistake", checked: false },
              { key: "rude", label: "Rude or hurtful", checked: true },
              { key: "nudity", label: "Nudity", checked: false },
              { key: "child", label: "Involves a minor", checked: false },
            ]}
            divider={{ afterKey: "nudity", label: "Goes straight to Everglow" }}
            footer="Anonymous to organizers."
          />
        </Section>

        <Section title="Card" only={only}>
          <ProfileCard
            title="Joined Oct 2026"
            photoUri={photo(40)}
            fields={[
              { label: "Name", value: "Maya Chen", showEdit: true },
              { label: "Username", value: "@maya.chen", showEdit: true },
            ]}
            accessibilityLabel="Maya Chen, @maya.chen"
          />
        </Section>

        <Section title="Lists" only={only}>
          <View>
            {PEOPLE.map(([name, role], i) => (
              <PersonRow
                key={name}
                number={i + 1}
                name={name}
                roleLabel={role}
                avatar={<Avatar userId={name} name={name} uri={photo(60 + i)} />}
              />
            ))}
            <PersonRow
              number={4}
              name="Dan Ruiz"
              roleLabel="Removed"
              gone
              avatar={<Avatar userId="dan" name="Dan Ruiz" uri={null} />}
            />
            <PersonActionRow
              avatar={<Avatar userId="dan" name="Dan Ruiz" uri={null} />}
              name="Dan Ruiz"
              detail={<EdgePrint uppercase={false}>@dan.ruiz</EdgePrint>}
              actionLabel="Let back in"
              actionA11y="Let Dan Ruiz back in"
              onAction={() => undefined}
              wraps
            />
          </View>
          <View accessibilityRole="radiogroup">
            <OptionRow title="Keep her photos" description="Everyone keeps them until the event closes." selected />
            <OptionRow title="Delete them too" description="All 31 are removed for everyone." selected={false} />
          </View>
        </Section>

        <Section title="DialogCard" only={only}>
          <View className="border-t-2 border-text bg-sheet px-5 pb-6 pt-5">
            <DialogCard
              edge="Photo 144 · by Leila"
              title="Delete it for everyone?"
              body="Leila and everyone in the event stop seeing it. This can’t be undone."
              actions={
                <>
                  <Button title="Delete photo 144" variant="danger" />
                  <Button title="Keep it" variant="secondary" />
                </>
              }
            />
          </View>
        </Section>

        <Section title="Screen state" only={only}>
          <ScreenState inline state="loading" />
          <ScreenState inline state="error" message="Couldn’t load your events." onRetry={() => undefined} />
          <ScreenState inline state="error" offline message="" onRetry={() => undefined} />
        </Section>
      </ScrollView>
      <FilmGrain />
    </SafeAreaView>
  );
};

export default DesignKitScreen;
