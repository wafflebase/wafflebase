# Lessons: 50 more official Korean forms

- **The rule list of law.go.kr lags.** The form search returned the
  2026-09-01 file of 식품 영업 신고서 while an amendment had been in force
  since that morning. The page a `source.url` opens is the current one, so
  compare its `bylSeq` with the file you have.
- **Look at promulgated amendments too.** 행정심판 청구서 changes on
  2027-01-01. The rule search lists pending versions next to the one in force;
  compare the form's text in each, since most amendments leave it alone.
- **A form without a date is not a defect.** It has not changed since its rule
  was enacted or rewritten in full. Four of the fifty are like that.
- **A merged cell can inflate its last row.** The importer gives the last row
  under a merged cell the height that is left over, so a taller row above it
  pushes the page over. Worth fixing in the importer.
- **A short sample hides a narrow blank.** The checks passed with
  `가나시 다라구`, and a real address was refused. Fill every address, e-mail,
  bank and company blank with a long ordinary value before calling it done.
- **Fixed-width faces squeeze Latin capitals, `@` and `%`.** `hangulWidths`
  gives each half an em. Turn it off for blanks that take such answers, but not
  where a tight letter spacing on the label depends on it.
- **Let someone else read the help.** The authors' own checks found no missing
  rule; reviewers who read the form's instructions afresh found several that
  would have changed an answer.
- **A test page without the app's fonts invents defects.** The editor was
  reported to leave a gap after `「`. The page used for the check mounted the
  engine without the stylesheet `DocsView` adds, so a system font drew the
  bracket. Load what the app loads before calling something an app bug. The
  gallery card renderer had the same omission, and there it was real.
- **Run the check of the version that is deployed.** Forms that passed here were
  refused by production, whose code reads and checks them again.
- **An exemption needs the exact label.** Exempting every label that goes on
  after 여권상 also let through 여권상 번호.
- **An all-zero sample passes checks a real number fails.** Use a sample with
  the shape of a real value where a check looks at the shape.
