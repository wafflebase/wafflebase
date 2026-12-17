import {
  IconAdjustmentsHorizontal,
  IconAlignJustified,
  IconCalendar,
  IconCircleDot,
  IconClock,
  IconLetterT,
  IconSelector,
  IconSquareCheck,
  IconStar,
} from "@tabler/icons-react";
import type { ComponentType } from "react";
import type { FormQuestionType } from "@wafflebase/core/forms";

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
