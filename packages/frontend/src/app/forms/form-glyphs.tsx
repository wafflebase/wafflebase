import { docsUrl } from "@/app/home/site-pages";
import {
  IconAdjustmentsHorizontal,
  IconAlignJustified,
  IconCalendar,
  IconCalendarTime,
  IconCircleDot,
  IconClock,
  IconExternalLink,
  IconLetterT,
  IconSelector,
  IconSquareCheck,
  IconStar,
} from "@tabler/icons-react";
import type { ComponentType } from "react";
import type { FormQuestionType } from "@wafflebase/core/forms";
import { cn } from "@/lib/utils";

type GlyphIcon = ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;

/** One drawn glyph per question type, shared by the outline, rail and type select. */
const QUESTION_TYPE_ICONS: Record<FormQuestionType, GlyphIcon> = {
  short: IconLetterT,
  paragraph: IconAlignJustified,
  choice: IconCircleDot,
  checkboxes: IconSquareCheck,
  dropdown: IconSelector,
  scale: IconAdjustmentsHorizontal,
  rating: IconStar,
  date: IconCalendar,
  time: IconClock,
  datetime: IconCalendarTime,
};

export function QuestionTypeGlyph({
  type,
  size = 16,
  className,
}: {
  type: FormQuestionType;
  size?: number;
  className?: string;
}) {
  const Icon = QUESTION_TYPE_ICONS[type] ?? IconLetterT;
  return <Icon size={size} className={className} aria-hidden />;
}

/** Forms pages on the docs site, absolute like the app's other docs links. */
const FORMS_DOCS = {
  branching: () => `${docsUrl("forms/sections-and-branching")}#send-respondents-to-a-section`,
  validation: () => `${docsUrl("forms/build-a-form")}#check-answers`,
  publishing: () => `${docsUrl("forms/collect-responses")}#publish-the-form`,
} as const;

/** A "Learn more" link to a Forms docs topic, in a new tab. */
export function LearnMoreLink({
  topic,
  label,
  children,
  className,
}: {
  topic: keyof typeof FORMS_DOCS;
  /** The accessible name: what the page explains. */
  label: string;
  children: string;
  className?: string;
}) {
  return (
    <a
      href={FORMS_DOCS[topic]()}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-sm text-xs font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50",
        className,
      )}
    >
      {children}
      <IconExternalLink size={12} aria-hidden />
    </a>
  );
}
