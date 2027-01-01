# Prepare 50 more official Korean forms

Ten official forms are live (`docs-fillable-forms.md`). This prepares fifty
more and publishes those that may go live. The form packages stay outside the
repository; only code and docs changes land here.

- [x] Download the 50 official HWP and PDF files from law.go.kr
- [x] Check each against the rule in force and its promulgated amendments
- [x] Convert them and compare page count and text with the official PDF
- [x] Fix the pages that did not match, in the forms' own content
- [x] Let a form that prints no revision date record its rule's enactment
- [x] Write the field list, samples and help of each form
- [x] Pass `forms:push --check` for all 50
- [x] Independent review of the filled pages against the official ones
- [x] Comparison document for the maintainer
- [x] Wait for the web fonts before painting a document's gallery card
- [x] Publish the 40 forms that production's v0.7.5 checks accept
- [x] Publish 9 more once a backend with this change is deployed
- [ ] Publish 행정심판 청구서 from 2027-01-01

## Review

- All 50 packages pass `forms:push --check` (98 pages, 1,671 fields, 273 of
  them for the person only). The ten published forms still pass.
- The package check measured text at full width. It now applies the form's own
  glyph scale, which a form set at 80% needs to keep its page count.
- Five reviewers who had not written the forms read every page. Their required
  fixes were made. Most were rules missing from a help text, and blanks too
  narrow for a full address.
- Long addresses still do not fit in five blanks: 식품 영업 신고서 주소,
  휴업ㆍ폐업 신고서 기타 장소, 표준근로계약서 업체명 (these three keep the page
  count with overflow allowed), and the corporate branch address on the two
  business registration forms (a page more; the help asks for a short one).
- 40 forms went live on 2026-12-31. The 92 listings there before did not change,
  and each new form's stored text matches its field list.
- Production checks a stored form again with its own code, and v0.7.5 refuses
  nine: four print no date (기초연금관련 위임장, 상가 확정일자 신청서, 건강보험
  분할납부 신청서, 청원서), four have a box or an address its identity-number
  check takes for a number (장기요양인정 신청서, 전입세대확인서 신청서, 주민등록표
  신청서 and its 위임용), and 장애인 등록 신청서 has both a passport name and
  narrow text. #1414 (`85d65f1b1`) was deployed with yorkie-team/devops#487 the
  same day, and the nine went live after it. 59 official forms are public.
- 행정심판 청구서 may go live from 2027-01-01, when its new form takes effect.
- Three organisation numbers were refused as a person's resident number. Their
  fields now say `corporateNumber`; the all-zero samples had hidden it.
