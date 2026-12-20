import { Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { SectionHead } from "./primitives/section-head";
import { homeSectionsMessages } from "./sections.messages";

function CheckMark() {
  return <Check className="size-4 text-[color:var(--wb-leaf)]" />;
}

function CrossMark() {
  return (
    <X className="size-4 text-[color:var(--wb-berry)] opacity-70" />
  );
}

type RowId = keyof ReturnType<typeof homeSectionsMessages>["why"]["rows"];

const rows: { id: RowId; wafflebase: ReactNode; others: ReactNode }[] = [
  {
    id: "suite",
    wafflebase: <CheckMark />,
    others: <CheckMark />,
  },
  {
    id: "coediting",
    wafflebase: <CheckMark />,
    others: <CheckMark />,
  },
  {
    id: "chat",
    wafflebase: <CheckMark />,
    others: <CheckMark />,
  },
  {
    // Google's own assistant edits a shared doc live too, so both get a
    // check: the row says agents are first-class here, not missing there.
    id: "agentsLive",
    wafflebase: <CheckMark />,
    others: <CheckMark />,
  },
  {
    id: "selfHosted",
    wafflebase: <CheckMark />,
    others: <CrossMark />,
  },
  {
    // The cross is about hosting it yourself, which follows from the row
    // above; it makes no claim about what Google offers agents.
    id: "agentsMcp",
    wafflebase: <CheckMark />,
    others: <CrossMark />,
  },
  {
    id: "apps",
    wafflebase: <CheckMark />,
    others: <CrossMark />,
  },
  {
    id: "source",
    wafflebase: <CheckMark />,
    others: <CrossMark />,
  },
];

export function WhySection() {
  const t = homeSectionsMessages().why;
  return (
    <section className="bg-[color:var(--wb-bg)] py-16 md:py-20 px-6 md:px-8">
      <div className="max-w-[1200px] mx-auto">
        <SectionHead
          title={t.title}
          sub={t.sub}
        />

        <div
          className="max-w-[640px] mx-auto rounded-2xl overflow-x-auto border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)]"
          style={{
            boxShadow:
              "0 1px 0 rgba(42,30,18,0.04), 0 12px 28px -16px rgba(42,30,18,0.18)",
          }}
        >
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr
                className="font-body text-[13.5px]"
                style={{
                  background:
                    "color-mix(in srgb, var(--wb-rule) 30%, var(--wb-paper))",
                }}
              >
                <th className="px-3 sm:px-5 py-3 text-left font-semibold text-[color:var(--wb-sub)]" />
                <th className="px-3 sm:px-5 py-3 text-center font-semibold text-[color:var(--wb-ink)]">
                  Wafflebase
                </th>
                <th className="px-3 sm:px-5 py-3 text-center font-semibold text-[color:var(--wb-sub)]">
                  Google Workspace
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr
                  key={row.id}
                  className="text-[14px]"
                  style={
                    i % 2 === 0
                      ? undefined
                      : {
                          background:
                            "color-mix(in srgb, var(--wb-rule) 12%, var(--wb-paper))",
                        }
                  }
                >
                  <th
                    scope="row"
                    className="px-3 sm:px-5 py-3 text-left font-normal text-[color:var(--wb-ink)] border-t border-[color:var(--wb-rule)]"
                  >
                    {t.rows[row.id]}
                  </th>
                  <td className="px-3 sm:px-5 py-3 border-t border-[color:var(--wb-rule)]">
                    <div className="flex items-center justify-center">
                      {row.wafflebase}
                    </div>
                  </td>
                  <td className="px-3 sm:px-5 py-3 border-t border-[color:var(--wb-rule)]">
                    <div className="flex items-center justify-center">
                      {row.others}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
