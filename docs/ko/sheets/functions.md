# 함수 참조

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

스프레드시트 수식에서 쓸 수 있는 모든 함수를 카테고리별로 묶어 구문과 간단한 설명을 정리했습니다.

**표기 규칙.** `[if_not_found]`처럼 대괄호로 묶은 인수는 생략할 수 있습니다. `, ...`는 인수를 반복할 수 있다는 뜻입니다. 함수 이름은 대소문자를 구분하지 않습니다.

**앱에서 보기.** 도구 모음에서 **함수**를 클릭하면 이 목록을 검색하고 셀에 함수를 삽입할 수 있습니다. 휴대폰에서는 ⋮(**서식 옵션 더보기**) 메뉴에 있습니다. 수식을 입력하는 방법은 [수식 작성하기](https://wafflebase.io/docs/ko/sheets/formulas.md)를 참고하세요.

| 카테고리 | 다루는 내용 |
|---|---|
| [날짜](#date) | 날짜, 시간, 작업일 |
| [엔지니어링](#engineering) | 진법 변환, 비트 연산, 복소수 |
| [재무](#financial) | 대출, 투자, 감가상각, 증권 |
| [정보](#info) | 값이나 셀의 유형 확인 |
| [논리](#logical) | 조건과 분기 |
| [검색](#lookup) | 값 찾기와 범위 재구성 |
| [수학](#math) | 산술, 반올림, 삼각 함수 |
| [연산자](#operator) | `+`, `=`, `&` 같은 연산자의 함수 형태 |
| [통계](#statistical) | 평균, 개수, 분포, 검정 |
| [텍스트](#text) | 텍스트 연결, 분할, 검색, 변경 |
| [데이터베이스](#database) | 표에서 조건과 일치하는 값 계산 |

::: info 참고
`FILTER`, `UNIQUE`, `SEQUENCE`, `SORTBY`, `VSTACK`, `TAKE`, `DROP`, `TOCOL`, `FLATTEN`, `SPLIT`은 전체 범위가 아니라 첫 번째 값만 반환합니다. [여러 값을 한 번에 반환하기](https://wafflebase.io/docs/ko/sheets/formulas.md#return-several-values-at-once)를 참고하세요.
:::

## 날짜 {#date}

| 함수 | 구문 | 설명 |
|---|---|---|
| `TODAY` | `TODAY()` | 현재 날짜를 반환합니다 |
| `NOW` | `NOW()` | 현재 날짜와 시간을 반환합니다 |
| `DATE` | `DATE(year, month, day)` | 연, 월, 일 값으로 날짜를 반환합니다 |
| `TIME` | `TIME(hour, minute, second)` | 시, 분, 초 값으로 시간을 반환합니다 |
| `DAYS` | `DAYS(end_date, start_date)` | 두 날짜 사이의 일수를 반환합니다 |
| `YEAR` | `YEAR(date)` | 날짜에서 연도를 반환합니다 |
| `MONTH` | `MONTH(date)` | 날짜에서 월(1~12)을 반환합니다 |
| `DAY` | `DAY(date)` | 날짜에서 일(1~31)을 반환합니다 |
| `HOUR` | `HOUR(time)` | 날짜/시간에서 시(0~23)를 반환합니다 |
| `MINUTE` | `MINUTE(time)` | 날짜/시간에서 분(0~59)을 반환합니다 |
| `SECOND` | `SECOND(time)` | 날짜/시간에서 초(0~59)를 반환합니다 |
| `WEEKDAY` | `WEEKDAY(date, [type])` | 요일을 숫자로 반환합니다 |
| `EDATE` | `EDATE(start_date, months)` | 지정한 날짜로부터 몇 개월 전 또는 후의 날짜를 반환합니다 |
| `EOMONTH` | `EOMONTH(start_date, months)` | 지정한 개월 수만큼 떨어진 달의 마지막 날을 반환합니다 |
| `NETWORKDAYS` | `NETWORKDAYS(start_date, end_date, [holidays])` | 두 날짜 사이의 순 작업일수를 반환합니다 |
| `DATEVALUE` | `DATEVALUE(date_string)` | 날짜 문자열을 날짜 값으로 변환합니다 |
| `TIMEVALUE` | `TIMEVALUE(time_string)` | 시간이 하루 중 차지하는 비율을 반환합니다 |
| `DATEDIF` | `DATEDIF(start_date, end_date, unit)` | 두 날짜 사이의 일, 월 또는 연 수를 계산합니다 |
| `WEEKNUM` | `WEEKNUM(date, [type])` | 해당 연도의 주 번호를 반환합니다 |
| `ISOWEEKNUM` | `ISOWEEKNUM(date)` | 해당 연도의 ISO 주 번호를 반환합니다 |
| `WORKDAY` | `WORKDAY(start_date, days, [holidays])` | 지정한 작업일수만큼 떨어진 날짜를 반환합니다 |
| `YEARFRAC` | `YEARFRAC(start_date, end_date, [basis])` | 두 날짜 사이의 기간을 연 단위 비율로 반환합니다 |
| `DAYS360` | `DAYS360(start_date, end_date, [method])` | 1년을 360일로 계산해 두 날짜 사이의 일수를 반환합니다 |
| `WORKDAY.INTL` | `WORKDAY.INTL(start_date, days, [weekend], [holidays])` | 주말을 지정해 작업일수만큼 떨어진 날짜를 반환합니다 |
| `NETWORKDAYS.INTL` | `NETWORKDAYS.INTL(start_date, end_date, [weekend], [holidays])` | 주말을 지정해 두 날짜 사이의 작업일수를 반환합니다 |

## 엔지니어링 {#engineering}

| 함수 | 구문 | 설명 |
|---|---|---|
| `DELTA` | `DELTA(number1, [number2])` | 두 값이 같은지 검사합니다 |
| `GESTEP` | `GESTEP(number, [step])` | 숫자가 기준값보다 크거나 같은지 검사합니다 |
| `ERF` | `ERF(lower_limit, [upper_limit])` | 오차 함수 값을 반환합니다 |
| `ERFC` | `ERFC(x)` | 여오차 함수 값을 반환합니다 |
| `CONVERT` | `CONVERT(number, from_unit, to_unit)` | 숫자를 한 측정 단위에서 다른 단위로 변환합니다 |
| `BITAND` | `BITAND(number1, number2)` | 두 숫자의 비트 AND 값을 반환합니다 |
| `BITOR` | `BITOR(number1, number2)` | 두 숫자의 비트 OR 값을 반환합니다 |
| `BITXOR` | `BITXOR(number1, number2)` | 두 숫자의 비트 XOR 값을 반환합니다 |
| `BITLSHIFT` | `BITLSHIFT(number, shift_amount)` | 숫자를 지정한 비트 수만큼 왼쪽으로 이동합니다 |
| `BITRSHIFT` | `BITRSHIFT(number, shift_amount)` | 숫자를 지정한 비트 수만큼 오른쪽으로 이동합니다 |
| `HEX2DEC` | `HEX2DEC(hex_string)` | 16진수를 10진수로 변환합니다 |
| `DEC2HEX` | `DEC2HEX(number, [places])` | 10진수를 16진수로 변환합니다 |
| `BIN2DEC` | `BIN2DEC(bin_string)` | 2진수를 10진수로 변환합니다 |
| `DEC2BIN` | `DEC2BIN(number, [places])` | 10진수를 2진수로 변환합니다 |
| `OCT2DEC` | `OCT2DEC(oct_string)` | 8진수를 10진수로 변환합니다 |
| `DEC2OCT` | `DEC2OCT(number, [places])` | 10진수를 8진수로 변환합니다 |
| `COMPLEX` | `COMPLEX(real, imaginary, [suffix])` | 실수부와 허수부로 복소수를 만듭니다 |
| `IMREAL` | `IMREAL(complex_number)` | 복소수의 실수부를 반환합니다 |
| `IMAGINARY` | `IMAGINARY(complex_number)` | 복소수의 허수부를 반환합니다 |
| `IMABS` | `IMABS(complex_number)` | 복소수의 절댓값(모듈러스)을 반환합니다 |
| `IMSUM` | `IMSUM(complex1, [complex2, ...])` | 복소수의 합을 반환합니다 |
| `IMSUB` | `IMSUB(complex1, complex2)` | 두 복소수의 차를 반환합니다 |
| `IMPRODUCT` | `IMPRODUCT(complex1, [complex2, ...])` | 복소수의 곱을 반환합니다 |
| `IMDIV` | `IMDIV(complex1, complex2)` | 두 복소수의 몫을 반환합니다 |
| `IMCONJUGATE` | `IMCONJUGATE(complex_number)` | 복소수의 켤레 복소수를 반환합니다 |
| `IMARGUMENT` | `IMARGUMENT(complex_number)` | 복소수의 편각을 라디안 단위로 반환합니다 |
| `IMPOWER` | `IMPOWER(complex_number, power)` | 복소수를 거듭제곱한 값을 반환합니다 |
| `IMSQRT` | `IMSQRT(complex_number)` | 복소수의 제곱근을 반환합니다 |
| `IMEXP` | `IMEXP(complex_number)` | e를 복소수만큼 거듭제곱한 값을 반환합니다 |
| `IMLN` | `IMLN(complex_number)` | 복소수의 자연로그를 반환합니다 |
| `IMLOG2` | `IMLOG2(complex_number)` | 복소수의 밑이 2인 로그를 반환합니다 |
| `IMLOG10` | `IMLOG10(complex_number)` | 복소수의 밑이 10인 로그를 반환합니다 |
| `IMSIN` | `IMSIN(complex_number)` | 복소수의 사인 값을 반환합니다 |
| `IMCOS` | `IMCOS(complex_number)` | 복소수의 코사인 값을 반환합니다 |
| `IMTAN` | `IMTAN(complex_number)` | 복소수의 탄젠트 값을 반환합니다 |
| `IMSINH` | `IMSINH(complex_number)` | 복소수의 쌍곡사인 값을 반환합니다 |
| `IMCOSH` | `IMCOSH(complex_number)` | 복소수의 쌍곡코사인 값을 반환합니다 |
| `IMSEC` | `IMSEC(complex_number)` | 복소수의 시컨트 값을 반환합니다 |
| `IMCSC` | `IMCSC(complex_number)` | 복소수의 코시컨트 값을 반환합니다 |
| `IMCOT` | `IMCOT(complex_number)` | 복소수의 코탄젠트 값을 반환합니다 |
| `HEX2BIN` | `HEX2BIN(hex_string, [places])` | 16진수를 2진수로 변환합니다 |
| `HEX2OCT` | `HEX2OCT(hex_string, [places])` | 16진수를 8진수로 변환합니다 |
| `BIN2HEX` | `BIN2HEX(bin_string, [places])` | 2진수를 16진수로 변환합니다 |
| `BIN2OCT` | `BIN2OCT(bin_string, [places])` | 2진수를 8진수로 변환합니다 |
| `OCT2HEX` | `OCT2HEX(oct_string, [places])` | 8진수를 16진수로 변환합니다 |
| `OCT2BIN` | `OCT2BIN(oct_string, [places])` | 8진수를 2진수로 변환합니다 |
| `BESSELJ` | `BESSELJ(x, n)` | 제1종 베셀 함수 Jn(x)의 값을 반환합니다 |
| `BESSELY` | `BESSELY(x, n)` | 제2종 베셀 함수 Yn(x)의 값을 반환합니다 |
| `BESSELI` | `BESSELI(x, n)` | 제1종 수정 베셀 함수 In(x)의 값을 반환합니다 |
| `BESSELK` | `BESSELK(x, n)` | 제2종 수정 베셀 함수 Kn(x)의 값을 반환합니다 |

## 재무 {#financial}

| 함수 | 구문 | 설명 |
|---|---|---|
| `PMT` | `PMT(rate, nper, pv, [fv], [type])` | 연금의 정기 납입액을 반환합니다 |
| `FV` | `FV(rate, nper, pmt, [pv], [type])` | 투자의 미래 가치를 반환합니다 |
| `PV` | `PV(rate, nper, pmt, [fv], [type])` | 투자의 현재 가치를 반환합니다 |
| `NPV` | `NPV(rate, value1, [value2, ...])` | 투자의 순현재가치를 반환합니다 |
| `NPER` | `NPER(rate, pmt, pv, [fv], [type])` | 투자에 필요한 기간 수를 반환합니다 |
| `IPMT` | `IPMT(rate, period, nper, pv, [fv], [type])` | 납입액 중 이자 부분을 반환합니다 |
| `PPMT` | `PPMT(rate, period, nper, pv, [fv], [type])` | 납입액 중 원금 부분을 반환합니다 |
| `SLN` | `SLN(cost, salvage, life)` | 자산의 정액법 감가상각액을 반환합니다 |
| `EFFECT` | `EFFECT(nominal_rate, periods_per_year)` | 연간 실질 이자율을 반환합니다 |
| `RATE` | `RATE(nper, pmt, pv, [fv], [type], [guess])` | 연금의 기간당 이자율을 반환합니다 |
| `IRR` | `IRR(values, [guess])` | 일련의 현금 흐름에 대한 내부 수익률을 반환합니다 |
| `DB` | `DB(cost, salvage, life, period, [month])` | 정률법으로 계산한 감가상각액을 반환합니다 |
| `DDB` | `DDB(cost, salvage, life, period, [factor])` | 이중 체감법으로 계산한 감가상각액을 반환합니다 |
| `NOMINAL` | `NOMINAL(effective_rate, periods_per_year)` | 연간 명목 이자율을 반환합니다 |
| `CUMIPMT` | `CUMIPMT(rate, nper, pv, start_period, end_period, type)` | 두 기간 사이에 지급한 누적 이자를 반환합니다 |
| `CUMPRINC` | `CUMPRINC(rate, nper, pv, start_period, end_period, type)` | 두 기간 사이에 상환한 누적 원금을 반환합니다 |
| `XNPV` | `XNPV(rate, values, dates)` | 불규칙한 현금 흐름의 순현재가치를 반환합니다 |
| `XIRR` | `XIRR(values, dates, [guess])` | 불규칙한 현금 흐름의 내부 수익률을 반환합니다 |
| `SYD` | `SYD(cost, salvage, life, period)` | 연수합계법으로 계산한 감가상각액을 반환합니다 |
| `MIRR` | `MIRR(values, finance_rate, reinvest_rate)` | 수정 내부 수익률을 반환합니다 |
| `TBILLEQ` | `TBILLEQ(settlement, maturity, discount)` | 국채(T-bill)의 채권 환산 수익률을 반환합니다 |
| `TBILLPRICE` | `TBILLPRICE(settlement, maturity, discount)` | 국채(T-bill)의 액면가 $100당 가격을 반환합니다 |
| `TBILLYIELD` | `TBILLYIELD(settlement, maturity, price)` | 국채(T-bill)의 수익률을 반환합니다 |
| `DOLLARDE` | `DOLLARDE(fractional_dollar, fraction)` | 분수로 표시된 달러 가격을 소수 가격으로 변환합니다 |
| `DOLLARFR` | `DOLLARFR(decimal_dollar, fraction)` | 소수로 표시된 달러 가격을 분수 가격으로 변환합니다 |
| `ACCRINT` | `ACCRINT(issue, first_interest, settlement, rate, par, frequency, [basis])` | 정기적으로 이자를 지급하는 증권의 경과 이자를 반환합니다 |
| `ACCRINTM` | `ACCRINTM(issue, settlement, rate, par, [basis])` | 만기에 이자를 지급하는 증권의 경과 이자를 반환합니다 |
| `COUPDAYBS` | `COUPDAYBS(settlement, maturity, frequency, [basis])` | 이자 기간 시작일부터 결산일까지의 일수를 반환합니다 |
| `COUPDAYS` | `COUPDAYS(settlement, maturity, frequency, [basis])` | 결산일이 속한 이자 기간의 일수를 반환합니다 |
| `COUPDAYSNC` | `COUPDAYSNC(settlement, maturity, frequency, [basis])` | 결산일부터 다음 이자 지급일까지의 일수를 반환합니다 |
| `COUPNCD` | `COUPNCD(settlement, maturity, frequency, [basis])` | 결산일 이후 다음 이자 지급일을 반환합니다 |
| `COUPNUM` | `COUPNUM(settlement, maturity, frequency, [basis])` | 결산일과 만기일 사이의 이자 지급 횟수를 반환합니다 |
| `COUPPCD` | `COUPPCD(settlement, maturity, frequency, [basis])` | 결산일 이전 직전 이자 지급일을 반환합니다 |
| `DISC` | `DISC(settlement, maturity, price, redemption, [basis])` | 증권의 할인율을 반환합니다 |
| `PRICEDISC` | `PRICEDISC(settlement, maturity, discount, redemption, [basis])` | 할인 증권의 가격을 반환합니다 |
| `YIELDDISC` | `YIELDDISC(settlement, maturity, price, redemption, [basis])` | 할인 증권의 연간 수익률을 반환합니다 |
| `DURATION` | `DURATION(settlement, maturity, coupon, yield, frequency, [basis])` | 증권의 매콜리 듀레이션을 반환합니다 |
| `MDURATION` | `MDURATION(settlement, maturity, coupon, yield, frequency, [basis])` | 증권의 수정 매콜리 듀레이션을 반환합니다 |
| `RECEIVED` | `RECEIVED(settlement, maturity, investment, discount, [basis])` | 전액 투자된 증권의 만기 수령액을 반환합니다 |
| `INTRATE` | `INTRATE(settlement, maturity, investment, redemption, [basis])` | 전액 투자된 증권의 이자율을 반환합니다 |
| `PRICE` | `PRICE(settlement, maturity, rate, yield, redemption, frequency, [basis])` | 정기 이자 지급 증권의 액면가 $100당 가격을 반환합니다 |
| `YIELD` | `YIELD(settlement, maturity, rate, price, redemption, frequency, [basis])` | 정기 이자 지급 증권의 수익률을 반환합니다 |
| `PRICEMAT` | `PRICEMAT(settlement, maturity, issue, rate, yield, [basis])` | 만기에 이자를 지급하는 증권의 가격을 반환합니다 |
| `YIELDMAT` | `YIELDMAT(settlement, maturity, issue, rate, price, [basis])` | 만기에 이자를 지급하는 증권의 수익률을 반환합니다 |
| `AMORLINC` | `AMORLINC(cost, purchase_date, first_period, salvage, period, rate, [basis])` | 회계 기간별 감가상각액(프랑스식 정액법)을 반환합니다 |
| `ISPMT` | `ISPMT(rate, period, nper, pv)` | 대출의 특정 기간에 지급한 이자를 반환합니다 |
| `FVSCHEDULE` | `FVSCHEDULE(principal, schedule)` | 일련의 이자율을 적용한 원금의 미래 가치를 반환합니다 |
| `PDURATION` | `PDURATION(rate, pv, fv)` | 투자가 지정한 가치에 도달하는 데 필요한 기간 수를 반환합니다 |
| `RRI` | `RRI(nper, pv, fv)` | 투자 성장에 해당하는 등가 이자율을 반환합니다 |

## 정보 {#info}

| 함수 | 구문 | 설명 |
|---|---|---|
| `ISBLANK` | `ISBLANK(value)` | 값이 비어 있는지 확인합니다 |
| `ISNUMBER` | `ISNUMBER(value)` | 값이 숫자인지 확인합니다 |
| `ISTEXT` | `ISTEXT(value)` | 값이 텍스트인지 확인합니다 |
| `ISERROR` | `ISERROR(value)` | 값이 오류인지 확인합니다 |
| `ISERR` | `ISERR(value)` | 값이 #N/A를 제외한 오류인지 확인합니다 |
| `ISNA` | `ISNA(value)` | 값이 #N/A 오류인지 확인합니다 |
| `ISLOGICAL` | `ISLOGICAL(value)` | 값이 논리값인지 확인합니다 |
| `ISNONTEXT` | `ISNONTEXT(value)` | 값이 텍스트가 아닌지 확인합니다 |
| `N` | `N(value)` | 값을 숫자로 변환합니다 |
| `TYPE` | `TYPE(value)` | 값의 데이터 유형을 나타내는 숫자를 반환합니다 |
| `NA` | `NA()` | #N/A 오류 값을 반환합니다 |
| `ERROR.TYPE` | `ERROR.TYPE(value)` | 오류 유형에 해당하는 숫자를 반환합니다 |
| `ISDATE` | `ISDATE(value)` | 값이 날짜인지 확인합니다 |
| `ISURL` | `ISURL(value)` | 값이 유효한 URL이면 TRUE를 반환합니다 |
| `ISFORMULA` | `ISFORMULA(cell)` | 셀에 수식이 있으면 TRUE를 반환합니다 |
| `FORMULATEXT` | `FORMULATEXT(cell)` | 셀의 수식을 문자열로 반환합니다 |
| `ISREF` | `ISREF(value)` | 값이 참조이면 TRUE를 반환합니다 |
| `SHEET` | `SHEET([value])` | 참조의 시트 번호를 반환합니다 |
| `SHEETS` | `SHEETS([reference])` | 참조에 포함된 시트 수를 반환합니다 |
| `AREAS` | `AREAS(reference)` | 참조에 포함된 영역 수를 반환합니다 |
| `CELL` | `CELL(info_type, [reference])` | 셀에 대한 정보를 반환합니다 |

## 논리 {#logical}

| 함수 | 구문 | 설명 |
|---|---|---|
| `IF` | `IF(condition, value_if_true, [value_if_false])` | 조건이 참이면 한 값을, 거짓이면 다른 값을 반환합니다 |
| `IFS` | `IFS(condition1, value1, [condition2, ...], [value2, ...])` | 조건이 참인 첫 번째 값을 반환합니다 |
| `SWITCH` | `SWITCH(expression, case1, value1, [case2_or_default, ...], [value2, ...])` | 표현식을 케이스/값 쌍과 비교해 일치하는 값을 반환합니다 |
| `AND` | `AND(logical1, [logical2, ...])` | 모든 인수가 참이면 TRUE를 반환합니다 |
| `OR` | `OR(logical1, [logical2, ...])` | 인수 중 하나라도 참이면 TRUE를 반환합니다 |
| `NOT` | `NOT(logical)` | 논리값의 반대 값을 반환합니다 |
| `TRUE` | `TRUE()` | 논리값 TRUE를 반환합니다 |
| `FALSE` | `FALSE()` | 논리값 FALSE를 반환합니다 |
| `IFERROR` | `IFERROR(value, value_if_error)` | 오류가 없으면 값을, 오류가 있으면 대체 값을 반환합니다 |
| `IFNA` | `IFNA(value, value_if_na)` | #N/A 오류가 없으면 값을, 있으면 대체 값을 반환합니다 |
| `XOR` | `XOR(logical1, [logical2, ...])` | TRUE인 인수가 홀수 개이면 TRUE를 반환합니다 |
| `CHOOSE` | `CHOOSE(index, value1, [value2, ...])` | 색인에 따라 목록에서 값을 반환합니다 |

## 검색 {#lookup}

| 함수 | 구문 | 설명 |
|---|---|---|
| `MATCH` | `MATCH(search_key, range, [search_type])` | 1차원 범위에서 항목의 위치를 반환합니다 |
| `INDEX` | `INDEX(reference, [row], [column])` | 범위에서 지정한 행과 열의 값을 반환합니다 |
| `VLOOKUP` | `VLOOKUP(search_key, range, index, [is_sorted])` | 범위의 첫 번째 열에서 값을 찾습니다 |
| `HLOOKUP` | `HLOOKUP(search_key, range, index, [is_sorted])` | 범위의 첫 번째 행에서 값을 찾습니다 |
| `ROW` | `ROW([reference])` | 참조의 행 번호를 반환합니다 |
| `COLUMN` | `COLUMN([reference])` | 참조의 열 번호를 반환합니다 |
| `ROWS` | `ROWS(range)` | 범위의 행 수를 반환합니다 |
| `COLUMNS` | `COLUMNS(range)` | 범위의 열 수를 반환합니다 |
| `ADDRESS` | `ADDRESS(row, column, [abs_num], [a1])` | 행 번호와 열 번호로 셀 참조를 텍스트로 반환합니다 |
| `HYPERLINK` | `HYPERLINK(url, [link_label])` | 셀에 하이퍼링크를 만듭니다 |
| `LOOKUP` | `LOOKUP(search_key, search_range, [result_range])` | 정렬된 범위에서 키를 검색합니다 |
| `INDIRECT` | `INDIRECT(cell_reference, [is_A1_notation])` | 텍스트 문자열로 지정한 참조를 반환합니다 |
| `XLOOKUP` | `XLOOKUP(search_key, lookup_range, return_range, [if_not_found], [match_mode], [search_mode])` | 범위에서 일치 항목을 찾아 대응하는 항목을 반환합니다 |
| `OFFSET` | `OFFSET(reference, rows, cols, [height], [width])` | 시작 참조에서 지정한 만큼 이동한 참조를 반환합니다 |
| `SORT` | `SORT(range, [sort_index], [sort_order])` | 데이터 범위를 정렬합니다 |
| `FLATTEN` | `FLATTEN(range)` | 범위를 하나의 열로 평면화합니다 |
| `TRANSPOSE` | `TRANSPOSE(range)` | 범위의 행과 열을 바꿉니다 |
| `XMATCH` | `XMATCH(lookup_value, lookup_array, [match_mode], [search_mode])` | 배열에서 값의 상대 위치를 반환합니다 |
| `TOCOL` | `TOCOL(array, [ignore], [scan_by_column])` | 배열을 하나의 열로 변환합니다 |
| `TOROW` | `TOROW(array, [ignore], [scan_by_column])` | 배열을 하나의 행으로 변환합니다 |
| `CHOOSEROWS` | `CHOOSEROWS(array, row_num1, [row_num2])` | 배열에서 지정한 행을 반환합니다 |
| `CHOOSECOLS` | `CHOOSECOLS(array, col_num1, [col_num2, ...])` | 배열에서 지정한 열을 반환합니다 |
| `TAKE` | `TAKE(array, rows, [columns])` | 배열의 처음 또는 끝에서 행이나 열을 반환합니다 |
| `DROP` | `DROP(array, rows, [columns])` | 배열의 처음 또는 끝에서 행이나 열을 제거합니다 |
| `HSTACK` | `HSTACK(range1, [range2, ...])` | 배열을 가로로 이어 붙입니다 |
| `VSTACK` | `VSTACK(range1, [range2])` | 배열을 세로로 이어 붙입니다 |
| `SORTBY` | `SORTBY(array, by_array, [sort_order])` | 다른 범위를 기준으로 범위를 정렬합니다 |
| `WRAPCOLS` | `WRAPCOLS(vector, wrap_count, [pad_with])` | 값으로 이루어진 행이나 열을 여러 열로 줄바꿈합니다 |
| `WRAPROWS` | `WRAPROWS(vector, wrap_count, [pad_with])` | 값으로 이루어진 행이나 열을 여러 행으로 줄바꿈합니다 |
| `FILTER` | `FILTER(array, include, [if_empty])` | 논리값 배열을 기준으로 배열을 필터링합니다 |
| `EXPAND` | `EXPAND(array, rows, [columns], [pad_with])` | 배열을 지정한 크기로 확장합니다 |

## 수학 {#math}

| 함수 | 구문 | 설명 |
|---|---|---|
| `SUM` | `SUM(number1, [number2, ...])` | 일련의 숫자의 합계를 반환합니다 |
| `ABS` | `ABS(number)` | 숫자의 절댓값을 반환합니다 |
| `ROUND` | `ROUND(value, [places])` | 숫자를 지정한 소수점 자릿수로 반올림합니다 |
| `ROUNDUP` | `ROUNDUP(value, [places])` | 숫자를 0에서 먼 방향으로 올림합니다 |
| `ROUNDDOWN` | `ROUNDDOWN(value, [places])` | 숫자를 0에 가까운 방향으로 내림합니다 |
| `INT` | `INT(value)` | 숫자를 가장 가까운 정수로 내림합니다 |
| `MOD` | `MOD(dividend, divisor)` | 나눗셈의 나머지를 반환합니다 |
| `SQRT` | `SQRT(value)` | 숫자의 양의 제곱근을 반환합니다 |
| `POWER` | `POWER(base, exponent)` | 숫자를 거듭제곱한 값을 반환합니다 |
| `PRODUCT` | `PRODUCT(number1, [number2, ...])` | 일련의 숫자를 곱합니다 |
| `RAND` | `RAND()` | 0과 1 사이의 난수를 반환합니다 |
| `RANDBETWEEN` | `RANDBETWEEN(low, high)` | 두 값 사이의 임의 정수를 반환합니다 |
| `COUNTBLANK` | `COUNTBLANK(value1, [value2, ...])` | 빈 셀의 개수를 셉니다 |
| `COUNTIF` | `COUNTIF(range, criterion)` | 범위에서 조건을 만족하는 값의 개수를 셉니다 |
| `SUMIF` | `SUMIF(range, criterion, [sum_range])` | 범위에서 조건을 만족하는 값의 합계를 구합니다 |
| `COUNTIFS` | `COUNTIFS(criteria_range1, criterion1, [criteria_range2, ...], [criterion2, ...])` | 여러 조건을 만족하는 값의 개수를 셉니다 |
| `SUMIFS` | `SUMIFS(sum_range, criteria_range1, criterion1, [criteria_range2, ...], [criterion2, ...])` | 여러 조건을 만족하는 값의 합계를 구합니다 |
| `PI` | `PI()` | 원주율(Pi) 값을 반환합니다 |
| `SIGN` | `SIGN(number)` | 숫자의 부호(-1, 0, 1)를 반환합니다 |
| `EVEN` | `EVEN(number)` | 숫자를 가장 가까운 짝수로 올림합니다 |
| `ODD` | `ODD(number)` | 숫자를 가장 가까운 홀수로 올림합니다 |
| `EXP` | `EXP(exponent)` | 자연상수 e를 거듭제곱한 값을 반환합니다 |
| `LN` | `LN(number)` | 숫자의 자연로그를 반환합니다 |
| `LOG` | `LOG(number, [base])` | 지정한 밑에 대한 숫자의 로그를 반환합니다 |
| `LOG10` | `LOG10(number)` | 밑이 10인 숫자의 로그를 반환합니다 |
| `SIN` | `SIN(angle)` | 라디안 단위 각도의 사인 값을 반환합니다 |
| `COS` | `COS(angle)` | 라디안 단위 각도의 코사인 값을 반환합니다 |
| `TAN` | `TAN(angle)` | 라디안 단위 각도의 탄젠트 값을 반환합니다 |
| `ASIN` | `ASIN(value)` | 값의 역사인을 라디안 단위로 반환합니다 |
| `ACOS` | `ACOS(value)` | 값의 역코사인을 라디안 단위로 반환합니다 |
| `ATAN` | `ATAN(value)` | 값의 역탄젠트를 라디안 단위로 반환합니다 |
| `ATAN2` | `ATAN2(x, y)` | x축과 점 사이의 각도를 반환합니다 |
| `DEGREES` | `DEGREES(angle)` | 라디안 단위 각도를 도 단위로 변환합니다 |
| `RADIANS` | `RADIANS(angle)` | 도 단위 각도를 라디안 단위로 변환합니다 |
| `CEILING` | `CEILING(number, [significance])` | 숫자를 가장 가까운 단위의 배수로 올림합니다 |
| `FLOOR` | `FLOOR(number, [significance])` | 숫자를 가장 가까운 단위의 배수로 내림합니다 |
| `TRUNC` | `TRUNC(number, [places])` | 숫자를 지정한 소수점 자릿수에서 잘라냅니다 |
| `MROUND` | `MROUND(number, multiple)` | 숫자를 가장 가까운 지정 배수로 반올림합니다 |
| `SUMPRODUCT` | `SUMPRODUCT(array1, [array2, ...])` | 대응하는 요소를 곱한 뒤 그 합계를 반환합니다 |
| `GCD` | `GCD(number1, [number2, ...])` | 최대공약수를 반환합니다 |
| `LCM` | `LCM(number1, [number2, ...])` | 최소공배수를 반환합니다 |
| `COMBIN` | `COMBIN(n, k)` | 주어진 항목 수에서 가능한 조합의 수를 반환합니다 |
| `FACT` | `FACT(number)` | 숫자의 계승(팩토리얼)을 반환합니다 |
| `QUOTIENT` | `QUOTIENT(numerator, denominator)` | 나눗셈 몫의 정수 부분을 반환합니다 |
| `SUMSQ` | `SUMSQ(number1, [number2, ...])` | 인수의 제곱의 합을 반환합니다 |
| `ISEVEN` | `ISEVEN(number)` | 숫자가 짝수인지 확인합니다 |
| `ISODD` | `ISODD(number)` | 숫자가 홀수인지 확인합니다 |
| `FACTDOUBLE` | `FACTDOUBLE(number)` | 숫자의 이중 계승을 반환합니다 |
| `BASE` | `BASE(number, base, [min_length])` | 숫자를 다른 진법의 텍스트로 변환합니다 |
| `DECIMAL` | `DECIMAL(text, base)` | 다른 진법의 텍스트를 10진수로 변환합니다 |
| `SQRTPI` | `SQRTPI(number)` | 숫자에 PI를 곱한 값의 제곱근을 반환합니다 |
| `SINH` | `SINH(number)` | 숫자의 쌍곡사인 값을 반환합니다 |
| `COSH` | `COSH(number)` | 숫자의 쌍곡코사인 값을 반환합니다 |
| `TANH` | `TANH(number)` | 숫자의 쌍곡탄젠트 값을 반환합니다 |
| `ASINH` | `ASINH(number)` | 숫자의 역쌍곡사인 값을 반환합니다 |
| `ACOSH` | `ACOSH(number)` | 숫자의 역쌍곡코사인 값을 반환합니다 |
| `ATANH` | `ATANH(number)` | 숫자의 역쌍곡탄젠트 값을 반환합니다 |
| `COT` | `COT(angle)` | 라디안 단위 각도의 코탄젠트 값을 반환합니다 |
| `CSC` | `CSC(angle)` | 라디안 단위 각도의 코시컨트 값을 반환합니다 |
| `SEC` | `SEC(angle)` | 라디안 단위 각도의 시컨트 값을 반환합니다 |
| `ARABIC` | `ARABIC(roman_numeral)` | 로마 숫자를 숫자로 변환합니다 |
| `ROMAN` | `ROMAN(number, [form])` | 숫자를 로마 숫자 텍스트로 변환합니다 |
| `MULTINOMIAL` | `MULTINOMIAL(number1, [number2, ...])` | 다항 계수를 반환합니다 |
| `SERIESSUM` | `SERIESSUM(x, n, m, coefficients)` | 멱급수의 합을 반환합니다 |
| `CEILING.MATH` | `CEILING.MATH(number, [significance], [mode])` | 숫자를 가장 가까운 정수 또는 단위의 배수로 올림합니다 |
| `FLOOR.MATH` | `FLOOR.MATH(number, [significance], [mode])` | 숫자를 가장 가까운 정수 또는 단위의 배수로 내림합니다 |
| `CEILING.PRECISE` | `CEILING.PRECISE(number, [significance])` | 부호와 관계없이 숫자를 가장 가까운 단위의 배수로 올림합니다 |
| `FLOOR.PRECISE` | `FLOOR.PRECISE(number, [significance])` | 부호와 관계없이 숫자를 가장 가까운 단위의 배수로 내림합니다 |
| `SUMX2MY2` | `SUMX2MY2(array_x, array_y)` | 대응하는 값의 제곱의 차를 모두 더한 값을 반환합니다 |
| `SUMX2PY2` | `SUMX2PY2(array_x, array_y)` | 대응하는 값의 제곱의 합을 모두 더한 값을 반환합니다 |
| `SUMXMY2` | `SUMXMY2(array_x, array_y)` | 대응하는 값의 차의 제곱을 모두 더한 값을 반환합니다 |
| `SEQUENCE` | `SEQUENCE(rows, [columns], [start], [step])` | 연속된 숫자 배열을 생성합니다 |
| `RANDARRAY` | `RANDARRAY([rows], [columns], [min], [max], [whole_number])` | 난수 배열을 생성합니다 |
| `SUBTOTAL` | `SUBTOTAL(function_num, ref1, [ref2, ...])` | 지정한 집계 함수로 부분합을 반환합니다 |
| `MDETERM` | `MDETERM(square_matrix)` | 정방 행렬의 행렬식을 반환합니다 |
| `COMBINA` | `COMBINA(n, k)` | 중복을 허용하는 조합의 수를 반환합니다 |
| `MMULT` | `MMULT(array1, array2)` | 두 배열의 행렬 곱을 반환합니다 |
| `MINVERSE` | `MINVERSE(array)` | 정방 배열의 역행렬을 반환합니다 |
| `ISO.CEILING` | `ISO.CEILING(number, [significance])` | 숫자를 가장 가까운 정수 또는 단위의 배수로 올림합니다 |
| `SECH` | `SECH(number)` | 숫자의 쌍곡시컨트 값을 반환합니다 |
| `CSCH` | `CSCH(number)` | 숫자의 쌍곡코시컨트 값을 반환합니다 |
| `COTH` | `COTH(number)` | 숫자의 쌍곡코탄젠트 값을 반환합니다 |
| `ACOT` | `ACOT(number)` | 숫자의 역코탄젠트 값을 반환합니다 |
| `ACOTH` | `ACOTH(number)` | 숫자의 역쌍곡코탄젠트 값을 반환합니다 |
| `MUNIT` | `MUNIT(dimension)` | 지정한 차원의 단위 행렬을 반환합니다 |

## 연산자 {#operator}

| 함수 | 구문 | 설명 |
|---|---|---|
| `CONCAT` | `CONCAT(text1, text2, [text3, ...])` | 텍스트 값을 하나의 문자열로 연결합니다 |
| `UNIQUE` | `UNIQUE(range)` | 범위에서 고유한 값을 반환합니다 |
| `ADD` | `ADD(value1, value2)` | 두 숫자의 합을 반환합니다 |
| `MINUS` | `MINUS(value1, value2)` | 두 숫자의 차를 반환합니다 |
| `MULTIPLY` | `MULTIPLY(factor1, factor2)` | 두 숫자의 곱을 반환합니다 |
| `DIVIDE` | `DIVIDE(dividend, divisor)` | 한 숫자를 다른 숫자로 나눈 결과를 반환합니다 |
| `POW` | `POW(base, exponent)` | 숫자를 거듭제곱한 결과를 반환합니다 |
| `UMINUS` | `UMINUS(value)` | 숫자의 부호를 바꾼 값을 반환합니다 |
| `UPLUS` | `UPLUS(value)` | 숫자에 단항 양수 연산을 적용한 값을 반환합니다 |
| `UNARY_PERCENT` | `UNARY_PERCENT(percentage)` | 값을 백분율로 해석한 값을 반환합니다 |
| `EQ` | `EQ(value1, value2)` | 두 값이 같으면 TRUE를 반환합니다 |
| `NE` | `NE(value1, value2)` | 두 값이 같지 않으면 TRUE를 반환합니다 |
| `LT` | `LT(value1, value2)` | 첫 번째 값이 두 번째 값보다 작으면 TRUE를 반환합니다 |
| `LTE` | `LTE(value1, value2)` | 첫 번째 값이 두 번째 값보다 작거나 같으면 TRUE를 반환합니다 |
| `GT` | `GT(value1, value2)` | 첫 번째 값이 두 번째 값보다 크면 TRUE를 반환합니다 |
| `GTE` | `GTE(value1, value2)` | 첫 번째 값이 두 번째 값보다 크거나 같으면 TRUE를 반환합니다 |
| `ISBETWEEN` | `ISBETWEEN(value_to_compare, lower_value, upper_value, [lower_value_is_inclusive], [upper_value_is_inclusive])` | 값이 두 값 사이에 있으면 TRUE를 반환합니다(기본적으로 경계 포함) |

## 통계 {#statistical}

| 함수 | 구문 | 설명 |
|---|---|---|
| `MEDIAN` | `MEDIAN(number1, [number2, ...])` | 일련의 숫자에서 중앙값을 반환합니다 |
| `AVERAGE` | `AVERAGE(number1, [number2, ...])` | 일련의 숫자의 평균을 반환합니다 |
| `MIN` | `MIN(number1, [number2, ...])` | 숫자 집합에서 가장 작은 값을 반환합니다 |
| `MAX` | `MAX(number1, [number2, ...])` | 숫자 집합에서 가장 큰 값을 반환합니다 |
| `COUNT` | `COUNT(value1, [value2, ...])` | 숫자 값의 개수를 셉니다 |
| `COUNTA` | `COUNTA(value1, [value2, ...])` | 비어 있지 않은 값의 개수를 셉니다 |
| `AVERAGEIF` | `AVERAGEIF(criteria_range, criterion, [average_range])` | 범위에서 조건을 만족하는 값의 평균을 반환합니다 |
| `AVERAGEIFS` | `AVERAGEIFS(average_range, criteria_range1, criterion1, [criteria_range2, ...], [criterion2, ...])` | 범위에서 여러 조건을 만족하는 값의 평균을 반환합니다 |
| `LARGE` | `LARGE(data, n)` | 데이터 집합에서 n번째로 큰 값을 반환합니다 |
| `SMALL` | `SMALL(data, n)` | 데이터 집합에서 n번째로 작은 값을 반환합니다 |
| `MINIFS` | `MINIFS(min_range, criteria_range1, criterion1, [criteria_range2, ...], [criterion2, ...])` | 범위에서 여러 조건을 만족하는 최솟값을 반환합니다 |
| `MAXIFS` | `MAXIFS(max_range, criteria_range1, criterion1, [criteria_range2, ...], [criterion2, ...])` | 범위에서 여러 조건을 만족하는 최댓값을 반환합니다 |
| `RANK` | `RANK(value, data, [order])` | 데이터 집합에서 값의 순위를 반환합니다 |
| `PERCENTILE` | `PERCENTILE(data, k)` | 데이터 집합의 k번째 백분위수를 반환합니다 |
| `STDEV` | `STDEV(number1, [number2, ...])` | 표본 표준편차를 반환합니다 |
| `STDEVP` | `STDEVP(number1, [number2, ...])` | 모집단 표준편차를 반환합니다 |
| `VAR` | `VAR(number1, [number2, ...])` | 표본 분산을 반환합니다 |
| `VARP` | `VARP(number1, [number2, ...])` | 모집단 분산을 반환합니다 |
| `MODE` | `MODE(number1, [number2, ...])` | 가장 자주 나타나는 값을 반환합니다 |
| `QUARTILE` | `QUARTILE(data, quart)` | 데이터 집합의 사분위수를 반환합니다 |
| `COUNTUNIQUE` | `COUNTUNIQUE(value1, [value2, ...])` | 목록에서 고유한 값의 개수를 셉니다 |
| `FORECAST` | `FORECAST(x, known_ys, known_xs)` | 선형 회귀를 사용해 주어진 x에 대한 y 값을 예측합니다 |
| `SLOPE` | `SLOPE(known_ys, known_xs)` | 선형 회귀선의 기울기를 반환합니다 |
| `INTERCEPT` | `INTERCEPT(known_ys, known_xs)` | 선형 회귀선의 y절편을 반환합니다 |
| `CORREL` | `CORREL(data_y, data_x)` | 피어슨 상관 계수를 반환합니다 |
| `GEOMEAN` | `GEOMEAN(number1, [number2, ...])` | 기하 평균을 반환합니다 |
| `HARMEAN` | `HARMEAN(number1, [number2, ...])` | 조화 평균을 반환합니다 |
| `AVEDEV` | `AVEDEV(number1, [number2, ...])` | 평균으로부터의 절대 편차의 평균을 반환합니다 |
| `DEVSQ` | `DEVSQ(number1, [number2, ...])` | 평균으로부터의 편차 제곱의 합을 반환합니다 |
| `TRIMMEAN` | `TRIMMEAN(data, percent)` | 데이터 집합의 양 끝을 제외한 내부 평균을 반환합니다 |
| `PERMUT` | `PERMUT(n, k)` | 주어진 개체 수에서 가능한 순열의 수를 반환합니다 |
| `AVERAGEA` | `AVERAGEA(value1, [value2, ...])` | 텍스트는 0으로, 논리값은 포함해 평균을 반환합니다 |
| `MINA` | `MINA(value1, [value2, ...])` | 텍스트는 0으로, 논리값은 포함해 최솟값을 반환합니다 |
| `MAXA` | `MAXA(value1, [value2, ...])` | 텍스트는 0으로, 논리값은 포함해 최댓값을 반환합니다 |
| `FISHER` | `FISHER(x)` | 피셔 변환 값을 반환합니다 |
| `FISHERINV` | `FISHERINV(y)` | 피셔 역변환 값을 반환합니다 |
| `GAMMA` | `GAMMA(number)` | 감마 함수 값을 반환합니다 |
| `GAMMALN` | `GAMMALN(number)` | 감마 함수의 자연로그를 반환합니다 |
| `NORMDIST` | `NORMDIST(x, mean, stdev, cumulative)` | 정규 분포 값을 반환합니다 |
| `NORMINV` | `NORMINV(probability, mean, stdev)` | 정규 분포의 역함수 값을 반환합니다 |
| `LOGNORMAL.DIST` | `LOGNORMAL.DIST(x, mean, stdev, cumulative)` | 로그 정규 분포 값을 반환합니다 |
| `LOGNORMAL.INV` | `LOGNORMAL.INV(probability, mean, stdev)` | 로그 정규 분포의 역함수 값을 반환합니다 |
| `STANDARDIZE` | `STANDARDIZE(x, mean, stdev)` | 정규화된 값(z-점수)을 반환합니다 |
| `WEIBULL.DIST` | `WEIBULL.DIST(x, alpha, beta, cumulative)` | 와이블 분포 값을 반환합니다 |
| `POISSON.DIST` | `POISSON.DIST(x, mean, cumulative)` | 푸아송 분포 값을 반환합니다 |
| `BINOM.DIST` | `BINOM.DIST(successes, trials, probability, cumulative)` | 이항 분포 확률을 반환합니다 |
| `EXPON.DIST` | `EXPON.DIST(x, lambda, cumulative)` | 지수 분포 값을 반환합니다 |
| `CONFIDENCE.NORM` | `CONFIDENCE.NORM(alpha, stdev, size)` | 정규 분포를 사용해 신뢰 구간을 반환합니다 |
| `CONFIDENCE.T` | `CONFIDENCE.T(alpha, stdev, size)` | t-분포를 사용해 신뢰 구간을 반환합니다 |
| `CHISQ.DIST` | `CHISQ.DIST(x, degrees_freedom, cumulative)` | 카이제곱 분포 값을 반환합니다 |
| `CHISQ.INV` | `CHISQ.INV(probability, degrees_freedom)` | 카이제곱 분포의 역함수 값을 반환합니다 |
| `T.DIST` | `T.DIST(x, degrees_freedom, cumulative)` | 스튜던트 t-분포 값을 반환합니다 |
| `T.INV` | `T.INV(probability, degrees_freedom)` | 스튜던트 t-분포의 역함수 값을 반환합니다 |
| `HYPGEOM.DIST` | `HYPGEOM.DIST(sample_s, number_sample, population_s, number_pop, cumulative)` | 초기하 분포 값을 반환합니다 |
| `NEGBINOM.DIST` | `NEGBINOM.DIST(failures, successes, probability, cumulative)` | 음이항 분포 값을 반환합니다 |
| `COVAR` | `COVAR(data_y, data_x)` | 두 데이터 집합의 모집단 공분산을 반환합니다 |
| `COVARIANCE.S` | `COVARIANCE.S(data_y, data_x)` | 두 데이터 집합의 표본 공분산을 반환합니다 |
| `RSQ` | `RSQ(known_ys, known_xs)` | 선형 회귀의 결정 계수(R 제곱)를 반환합니다 |
| `STEYX` | `STEYX(known_ys, known_xs)` | 회귀에서 예측한 y 값의 표준 오차를 반환합니다 |
| `PERCENTILE.EXC` | `PERCENTILE.EXC(data, k)` | 경계 제외 보간법으로 k번째 백분위수를 반환합니다 |
| `QUARTILE.EXC` | `QUARTILE.EXC(data, quart)` | 데이터 집합의 사분위수를 경계 제외 방식으로 반환합니다 |
| `RANK.AVG` | `RANK.AVG(value, data, [is_ascending])` | 값의 순위를 반환하며, 동순위는 평균 순위로 처리합니다 |
| `PERCENTRANK` | `PERCENTRANK(data, x, [significance])` | 데이터 집합에서 값의 백분율 순위를 반환합니다(경계 포함) |
| `PERCENTRANK.EXC` | `PERCENTRANK.EXC(data, x, [significance])` | 데이터 집합에서 값의 백분율 순위를 반환합니다(경계 제외) |
| `BETA.DIST` | `BETA.DIST(x, alpha, beta, cumulative, [A], [B])` | 베타 분포 확률을 반환합니다 |
| `BETA.INV` | `BETA.INV(probability, alpha, beta, [A], [B])` | 베타 누적 분포의 역함수 값을 반환합니다 |
| `F.DIST` | `F.DIST(x, deg_freedom1, deg_freedom2, cumulative)` | F 확률 분포 값을 반환합니다 |
| `F.INV` | `F.INV(probability, deg_freedom1, deg_freedom2)` | F 확률 분포의 역함수 값을 반환합니다 |
| `GAMMA.DIST` | `GAMMA.DIST(x, alpha, beta, cumulative)` | 감마 분포 확률을 반환합니다 |
| `GAMMA.INV` | `GAMMA.INV(probability, alpha, beta)` | 감마 누적 분포의 역함수 값을 반환합니다 |
| `CHISQ.DIST.RT` | `CHISQ.DIST.RT(x, degrees_freedom)` | 우측 꼬리 카이제곱 분포 확률을 반환합니다 |
| `CHISQ.INV.RT` | `CHISQ.INV.RT(probability, degrees_freedom)` | 우측 꼬리 카이제곱 분포의 역함수 값을 반환합니다 |
| `T.DIST.RT` | `T.DIST.RT(x, degrees_freedom)` | 우측 꼬리 스튜던트 t-분포 값을 반환합니다 |
| `T.DIST.2T` | `T.DIST.2T(x, degrees_freedom)` | 양측 꼬리 스튜던트 t-분포 값을 반환합니다 |
| `T.INV.2T` | `T.INV.2T(probability, degrees_freedom)` | 양측 꼬리 스튜던트 t-분포의 역함수 값을 반환합니다 |
| `F.DIST.RT` | `F.DIST.RT(x, deg_freedom1, deg_freedom2)` | 우측 꼬리 F 확률 분포 값을 반환합니다 |
| `F.INV.RT` | `F.INV.RT(probability, deg_freedom1, deg_freedom2)` | 우측 꼬리 F 확률 분포의 역함수 값을 반환합니다 |
| `BINOM.INV` | `BINOM.INV(trials, probability_s, alpha)` | 누적 이항 분포가 알파 이상이 되는 가장 작은 값을 반환합니다 |
| `NORM.S.DIST` | `NORM.S.DIST(z, cumulative)` | 표준 정규 분포 확률을 반환합니다 |
| `NORM.S.INV` | `NORM.S.INV(probability)` | 표준 정규 분포의 역함수 값을 반환합니다 |
| `VARA` | `VARA(value1, [value2, ...])` | 텍스트와 논리값을 포함해 표본 분산을 반환합니다 |
| `VARPA` | `VARPA(value1, [value2, ...])` | 텍스트와 논리값을 포함해 모집단 분산을 반환합니다 |
| `SKEW` | `SKEW(value1, [value2, ...])` | 데이터 집합의 왜도를 반환합니다 |
| `KURT` | `KURT(value1, [value2, ...])` | 데이터 집합의 초과 첨도를 반환합니다 |
| `PROB` | `PROB(x_range, prob_range, lower_limit, [upper_limit])` | 범위의 값이 두 한계 사이에 있을 확률을 반환합니다 |
| `GROWTH` | `GROWTH(known_y, [known_x], [new_x])` | 기존 데이터로 예상 지수 성장 값을 계산합니다 |
| `TREND` | `TREND(known_y, [known_x], [new_x])` | 최소 제곱 회귀로 예상 선형 추세 값을 계산합니다 |
| `LINEST` | `LINEST(known_y, [known_x])` | 선형 회귀선의 기울기를 반환합니다 |
| `LOGEST` | `LOGEST(known_y, [known_x])` | 지수 회귀의 성장률을 반환합니다 |
| `FREQUENCY` | `FREQUENCY(data_array, bins_array)` | 값이 각 구간에 몇 번 나타나는지 계산합니다 |
| `MODE.MULT` | `MODE.MULT(number1, [number2, ...])` | 데이터 집합에서 가장 자주 나타나는 값들을 반환합니다 |
| `AGGREGATE` | `AGGREGATE(function_num, options, ref1, [ref2, ...])` | 오류와 숨겨진 행을 무시하고 집계 계산 결과를 반환합니다 |
| `PERMUTATIONA` | `PERMUTATIONA(n, k)` | 중복을 허용하는 순열의 수를 반환합니다 |
| `T.TEST` | `T.TEST(range1, range2, tails, type)` | 스튜던트 t-검정의 확률을 반환합니다 |
| `Z.TEST` | `Z.TEST(range, value, [sigma])` | z-검정의 단측 p-값을 반환합니다 |
| `GAUSS` | `GAUSS(z)` | 0과 z 표준편차 사이에 있을 확률을 반환합니다 |
| `PHI` | `PHI(x)` | 표준 정규 밀도 함수 값을 반환합니다 |
| `STDEVA` | `STDEVA(value1, [value2])` | 텍스트와 논리값을 포함해 표본의 표준편차를 반환합니다 |
| `STDEVPA` | `STDEVPA(value1, [value2])` | 텍스트와 논리값을 포함해 모집단의 표준편차를 반환합니다 |
| `SKEW.P` | `SKEW.P(number1, [number2])` | 분포의 모집단 왜도를 반환합니다 |
| `CHISQ.TEST` | `CHISQ.TEST(actual_range, expected_range)` | 독립성에 대한 카이제곱 검정 결과를 반환합니다 |
| `F.TEST` | `F.TEST(array1, array2)` | F-검정 결과를 반환합니다 |
| `BINOM.DIST.RANGE` | `BINOM.DIST.RANGE(trials, probability_s, number_s, [number_s2])` | 이항 분포를 사용해 시행 결과의 확률을 반환합니다 |
| `STDEV.S` | `STDEV.S(number1, [number2, ...])` | 표본 표준편차를 반환합니다(STDEV와 동일) |
| `STDEV.P` | `STDEV.P(number1, [number2, ...])` | 모집단 표준편차를 반환합니다(STDEVP와 동일) |
| `VAR.S` | `VAR.S(number1, [number2, ...])` | 표본 분산을 반환합니다(VAR와 동일) |
| `VAR.P` | `VAR.P(number1, [number2, ...])` | 모집단 분산을 반환합니다(VARP와 동일) |
| `MODE.SNGL` | `MODE.SNGL(number1, [number2, ...])` | 가장 자주 나타나는 값을 반환합니다(MODE와 동일) |
| `NORM.DIST` | `NORM.DIST(x, mean, stdev, cumulative)` | 정규 분포 값을 반환합니다(NORMDIST와 동일) |
| `NORM.INV` | `NORM.INV(probability, mean, stdev)` | 정규 분포의 역함수 값을 반환합니다(NORMINV와 동일) |
| `QUARTILE.INC` | `QUARTILE.INC(data, quart)` | 데이터 집합의 사분위수를 반환합니다(QUARTILE과 동일) |
| `PERCENTILE.INC` | `PERCENTILE.INC(data, k)` | 데이터 집합의 k번째 백분위수를 반환합니다(PERCENTILE과 동일) |
| `RANK.EQ` | `RANK.EQ(value, data, [order])` | 데이터 집합에서 값의 순위를 반환합니다(RANK와 동일) |
| `PERCENTRANK.INC` | `PERCENTRANK.INC(data, x, [significance])` | 데이터 집합에서 값의 백분율 순위를 반환합니다(PERCENTRANK와 동일) |
| `COVARIANCE.P` | `COVARIANCE.P(data_y, data_x)` | 두 데이터 집합의 모집단 공분산을 반환합니다(COVAR와 동일) |
| `FORECAST.LINEAR` | `FORECAST.LINEAR(x, known_ys, known_xs)` | 선형 회귀를 사용해 주어진 x에 대한 y 값을 예측합니다(FORECAST와 동일) |

## 텍스트 {#text}

| 함수 | 구문 | 설명 |
|---|---|---|
| `TRIM` | `TRIM(text)` | 텍스트 앞뒤의 공백을 제거합니다 |
| `LEN` | `LEN(text)` | 텍스트 문자열의 문자 수를 반환합니다 |
| `LEFT` | `LEFT(text, [num_chars])` | 텍스트 문자열의 왼쪽부터 문자를 반환합니다 |
| `RIGHT` | `RIGHT(text, [num_chars])` | 텍스트 문자열의 오른쪽부터 문자를 반환합니다 |
| `MID` | `MID(text, start_num, num_chars)` | 텍스트 문자열의 중간에서 문자를 반환합니다 |
| `CONCATENATE` | `CONCATENATE(text1, text2, [text3, ...])` | 두 개 이상의 텍스트 문자열을 하나로 연결합니다 |
| `FIND` | `FIND(search_for, text_to_search, [starting_at])` | 텍스트 안에서 다른 텍스트를 찾습니다(대소문자 구분) |
| `SEARCH` | `SEARCH(search_for, text_to_search, [starting_at])` | 텍스트 안에서 다른 텍스트를 찾습니다(대소문자 구분 안 함) |
| `TEXTJOIN` | `TEXTJOIN(delimiter, ignore_empty, text1, [text2, ...])` | 구분자를 사용해 텍스트 값을 연결합니다 |
| `LOWER` | `LOWER(text)` | 텍스트를 소문자로 변환합니다 |
| `UPPER` | `UPPER(text)` | 텍스트를 대문자로 변환합니다 |
| `PROPER` | `PROPER(text)` | 텍스트의 각 단어 첫 글자를 대문자로 바꿉니다 |
| `SUBSTITUTE` | `SUBSTITUTE(text, search_for, replace_with, [occurrence])` | 문자열에서 기존 텍스트를 새 텍스트로 바꿉니다 |
| `EXACT` | `EXACT(text1, text2)` | 두 문자열이 정확히 같은지 검사합니다(대소문자 구분) |
| `REPLACE` | `REPLACE(old_text, start_num, num_chars, new_text)` | 텍스트 문자열의 일부를 다른 텍스트로 바꿉니다 |
| `REPT` | `REPT(text, number_times)` | 텍스트를 지정한 횟수만큼 반복합니다 |
| `T` | `T(value)` | 값이 가리키는 텍스트를 반환합니다 |
| `VALUE` | `VALUE(text)` | 숫자를 나타내는 텍스트 문자열을 숫자로 변환합니다 |
| `TEXT` | `TEXT(number, format)` | 숫자에 서식을 적용해 텍스트로 변환합니다 |
| `CHAR` | `CHAR(number)` | 코드 번호에 해당하는 문자를 반환합니다 |
| `CODE` | `CODE(text)` | 텍스트 문자열의 첫 번째 문자의 숫자 코드를 반환합니다 |
| `CLEAN` | `CLEAN(text)` | 텍스트에서 인쇄할 수 없는 문자를 모두 제거합니다 |
| `NUMBERVALUE` | `NUMBERVALUE(text, [decimal_separator], [group_separator])` | 로캘과 관계없이 텍스트를 숫자로 변환합니다 |
| `FIXED` | `FIXED(number, [decimals], [no_commas])` | 숫자를 고정된 소수점 자릿수로 서식 지정합니다 |
| `DOLLAR` | `DOLLAR(number, [decimals])` | 숫자를 달러 기호가 붙은 통화 형식으로 지정합니다 |
| `SPLIT` | `SPLIT(text, delimiter, [split_by_each], [remove_empty])` | 구분자를 기준으로 텍스트를 분할합니다 |
| `JOIN` | `JOIN(delimiter, value1, [value2, ...])` | 구분자를 사용해 값을 연결합니다 |
| `REGEXMATCH` | `REGEXMATCH(text, regular_expression)` | 텍스트가 정규 표현식과 일치하는지 반환합니다 |
| `REGEXEXTRACT` | `REGEXEXTRACT(text, regular_expression)` | 정규 표현식과 일치하는 부분 문자열을 추출합니다 |
| `REGEXREPLACE` | `REGEXREPLACE(text, regular_expression, replacement)` | 정규 표현식과 일치하는 텍스트를 바꿉니다 |
| `UNICODE` | `UNICODE(text)` | 첫 번째 문자의 유니코드 코드 포인트를 반환합니다 |
| `UNICHAR` | `UNICHAR(number)` | 코드 포인트에 해당하는 유니코드 문자를 반환합니다 |
| `ENCODEURL` | `ENCODEURL(text)` | URL에 사용할 수 있도록 문자열을 인코딩합니다 |
| `TEXTBEFORE` | `TEXTBEFORE(text, delimiter, [instance_num])` | 지정한 구분자 앞의 텍스트를 반환합니다 |
| `TEXTAFTER` | `TEXTAFTER(text, delimiter, [instance_num])` | 지정한 구분자 뒤의 텍스트를 반환합니다 |
| `VALUETOTEXT` | `VALUETOTEXT(value, [format])` | 값을 텍스트로 변환합니다 |
| `TEXTSPLIT` | `TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty])` | 구분자를 기준으로 텍스트를 여러 부분으로 나눕니다 |
| `LENB` | `LENB(text)` | 텍스트 문자열의 바이트 수(UTF-8)를 반환합니다 |
| `LEFTB` | `LEFTB(text, [num_bytes])` | 바이트 수를 기준으로 텍스트 문자열의 왼쪽 문자를 반환합니다 |
| `RIGHTB` | `RIGHTB(text, [num_bytes])` | 바이트 수를 기준으로 텍스트 문자열의 오른쪽 문자를 반환합니다 |
| `MIDB` | `MIDB(text, start_num, num_bytes)` | 바이트 위치를 기준으로 텍스트 문자열 중간의 문자를 반환합니다 |
| `FINDB` | `FINDB(search_for, text_to_search, [starting_at])` | 바이트 위치를 기준으로 텍스트 안에서 다른 텍스트를 찾습니다(대소문자 구분) |
| `SEARCHB` | `SEARCHB(search_for, text_to_search, [starting_at])` | 바이트 위치를 기준으로 텍스트 안에서 다른 텍스트를 찾습니다(대소문자 구분 안 함) |
| `REPLACEB` | `REPLACEB(old_text, start_num, num_bytes, new_text)` | 바이트 위치를 기준으로 텍스트 문자열의 일부를 바꿉니다 |
| `ASC` | `ASC(text)` | 전각(더블바이트) 문자를 반각 문자로 변환합니다 |

## 데이터베이스 {#database}

| 함수 | 구문 | 설명 |
|---|---|---|
| `DSUM` | `DSUM(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 값의 합계를 구합니다 |
| `DCOUNT` | `DCOUNT(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 숫자 값의 개수를 셉니다 |
| `DCOUNTA` | `DCOUNTA(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 비어 있지 않은 값의 개수를 셉니다 |
| `DAVERAGE` | `DAVERAGE(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 값의 평균을 구합니다 |
| `DMAX` | `DMAX(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 최댓값을 반환합니다 |
| `DMIN` | `DMIN(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 최솟값을 반환합니다 |
| `DPRODUCT` | `DPRODUCT(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 값의 곱을 반환합니다 |
| `DGET` | `DGET(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 단일 값을 반환합니다 |
| `DSTDEV` | `DSTDEV(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 값의 표본 표준편차를 반환합니다 |
| `DSTDEVP` | `DSTDEVP(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 값의 모집단 표준편차를 반환합니다 |
| `DVAR` | `DVAR(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 값의 표본 분산을 반환합니다 |
| `DVARP` | `DVARP(database, field, criteria)` | 데이터베이스 필드에서 조건과 일치하는 값의 모집단 분산을 반환합니다 |

## 관련 문서 {#related}

- [수식 작성하기](https://wafflebase.io/docs/ko/sheets/formulas.md): 수식을 입력하고, 다른 탭을 참조하고, 오류 값을 해결합니다.
- [예산표 만들기](https://wafflebase.io/docs/ko/sheets/build-a-budget.md): `SUM`과 `IF`를 사용한 예제를 따라 해 봅니다.
