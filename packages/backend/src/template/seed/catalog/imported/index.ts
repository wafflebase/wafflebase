import type { TemplateSeed } from '../../types';
import { loadImportedForm } from './load';

/**
 * Official forms converted from the agency's own file. One directory per
 * form; `imported.spec.ts` fails when a directory is not listed here.
 *
 * A card says what the form is for, which form it is and when it was revised,
 * and that it does not come from the agency.
 */
const DISCLAIMER =
  '작성 편의를 위해 옮긴 서식으로, 해당 기관이 제공하는 것이 아닙니다. 제출 전에 최신 서식인지 확인하세요.';

const card = (
  slug: string,
  title: string,
  purpose: string,
  form: string,
  tags: string[],
): TemplateSeed =>
  loadImportedForm({
    slug,
    title,
    description: `${purpose} ${form}. ${DISCLAIMER}`,
    category: 'operations/requests',
    tags: ['공공서식', ...tags],
  });

export const seeds: TemplateSeed[] = [
  card(
    'kr-information-disclosure-request.ko',
    '정보공개 청구서',
    '공공기관이 가진 정보의 공개를 청구할 때 씁니다.',
    '공공기관의 정보공개에 관한 법률 시행규칙 별지 제1호의2서식(2024. 9. 13. 개정)',
    ['정보공개', '청구서'],
  ),
  card(
    'kr-information-disclosure-proxy.ko',
    '정보공개 위임장',
    '정보공개 청구나 공개된 정보의 수령을 다른 사람에게 맡길 때 씁니다.',
    '공공기관의 정보공개에 관한 법률 시행규칙 별지 제8호서식(2014. 5. 28. 개정)',
    ['정보공개', '위임장'],
  ),
  card(
    'kr-third-party-opinion.ko',
    '제3자 의견서(비공개 요청서)',
    '나와 관련된 정보가 공개 청구되었다는 통지를 받고 의견을 내거나 비공개를 요청할 때 씁니다.',
    '공공기관의 정보공개에 관한 법률 시행규칙 별지 제5호서식(2021. 6. 23. 개정)',
    ['정보공개', '의견서'],
  ),
  card(
    'kr-civil-petition-proxy.ko',
    '위임장(민원 처리)',
    '민원의 신청이나 서류 수령을 다른 사람에게 맡길 때 씁니다.',
    '민원 처리에 관한 법률 시행규칙 별지 제3호서식(2023. 3. 30. 개정)',
    ['민원', '위임장'],
  ),
  card(
    'kr-tax-delivery-address-report.ko',
    '송달장소(변경)신고서',
    '세무서가 보내는 서류를 받을 장소를 신고하거나 바꿀 때 씁니다.',
    '국세기본법 시행규칙 별지 제3호서식(2020. 3. 13. 개정)',
    ['세금', '신고서', '송달장소'],
  ),
  card(
    'kr-tax-refund-account-report.ko',
    '계좌개설(변경)신고서',
    '국세 환급금을 받을 계좌를 신고하거나 바꿀 때 씁니다.',
    '국세기본법 시행규칙 별지 제22호서식(2021. 3. 16. 개정)',
    ['세금', '신고서', '환급계좌'],
  ),
  card(
    'kr-housing-lease-report.ko',
    '주택 임대차 계약 신고서',
    '주택의 전월세 계약을 맺거나 갱신한 뒤 신고할 때 씁니다.',
    '부동산 거래신고 등에 관한 법률 시행규칙 별지 제5호의2서식(2023. 12. 29. 개정)',
    ['부동산', '임대차', '신고서'],
  ),
  card(
    'kr-lease-information-request.ko',
    '임대차 정보제공 요청서',
    '주택의 확정일자 부여현황 등 임대차 정보를 요청할 때 씁니다.',
    '주택임대차계약증서상의 확정일자 부여 및 임대차 정보제공에 관한 규칙 별지 제3호서식(2020. 9. 29. 개정)',
    ['부동산', '임대차', '요청서'],
  ),
  card(
    'kr-administrative-opinion.ko',
    '의견제출서',
    '행정청이 하려는 처분이나 위반사실 공표에 대해 의견을 낼 때 씁니다.',
    '행정절차법 시행규칙 별지 제11호서식(2022. 7. 11. 개정)',
    ['행정절차', '의견서'],
  ),
  card(
    'kr-income-tax-withholding-adjustment.ko',
    '소득세 원천징수세액 조정신청서',
    '매월 급여에서 떼는 소득세를 120%, 100%, 80% 중에서 골라 조정할 때 씁니다.',
    '소득세법 시행규칙 별지 제24호의2서식(2015. 6. 30. 신설)',
    ['세금', '신청서', '근로소득'],
  ),
];
