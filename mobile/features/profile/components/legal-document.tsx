import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { ScrollView, Text, View } from "react-native";

export type LegalSection = {
  heading: string;
  body: string;
};

type LegalDocumentProps = {
  intro: string;
  lastUpdated: string;
  sections: LegalSection[];
};

export const LegalDocument = ({ intro, lastUpdated, sections }: LegalDocumentProps) => (
  <ScrollView className="flex-1 bg-ground" contentContainerClassName="gap-6 px-5 pt-5 pb-6">
    <View className="gap-3">
      <Text className="font-sans text-body text-text">{intro}</Text>
      <EdgePrint>Last updated {lastUpdated}</EdgePrint>
    </View>
    {sections.map((section) => (
      <View key={section.heading} className="gap-2">
        <Display variant="roll" accessibilityRole="header">
          {section.heading}
        </Display>
        <Text className="font-sans text-body text-text-2">{section.body}</Text>
      </View>
    ))}
  </ScrollView>
);
