import { APP_SESSION_DAYS } from "./domain.js";
import type { LegalProfile } from "./config.js";
import { publicPage } from "./public-ui.js";

export const PRIVACY_EFFECTIVE_DATE = "2026-12-31";
export const PRIVACY_VERSION = PRIVACY_EFFECTIVE_DATE;
export const LOCATION_TERMS_VERSION = "2026-12-31";

export function privacyPage(legal: LegalProfile): string {
  return publicPage(
    "개인정보처리방침",
    "eTAS 간편 제출 서비스의 개인정보 처리 목적, 항목, 보유기간과 이용자 권리를 안내합니다.",
    "privacy",
    `<main class="subpage wrap legal-document">
      <section class="subpage-title"><p class="eyebrow">PRIVACY</p><h1>개인정보처리방침</h1><p>시행일 ${PRIVACY_EFFECTIVE_DATE}</p></section>
      ${legalNotice(legal)}
      <section class="legal-section"><h2>1. 처리자와 책임자</h2><p>${processingRoleDescription(legal)}</p><ul><li><strong>대표자</strong> ${value(legal.representativeName)}</li><li><strong>주소</strong> ${value(legal.address)}</li><li><strong>운영 처리 구조</strong> ${value(processingRoleLabel(legal.processingRole))}</li><li><strong>개인정보 보호책임자</strong> ${value(legal.privacyOfficer)}</li><li><strong>권리행사·고충 연락처</strong> ${value(legal.privacyContact)} / ${value(legal.servicePhone)}</li></ul></section>
      <section class="legal-section"><h2>2. 처리 목적·항목·보유기간</h2><table><thead><tr><th>목적</th><th>처리 항목</th><th>보유기간</th></tr></thead><tbody>
        <tr><td>앱 계정 발급과 로그인</td><td>관리자가 발급한 아이디, 비밀번호 해시, 계정 활성화 상태, 발급일과 마지막 로그인 시각, 연결한 기기 식별정보</td><td>앱 계정 삭제 시까지</td></tr>
        <tr><td>로그인 유지와 동의 확인</td><td>세션 토큰 해시, 세션 만료 시각, 약관 버전·동의시각·접속정보 해시</td><td>로그인은 최대 ${APP_SESSION_DAYS}일간 유효하며, 동의 기록은 앱 계정 삭제 시까지 보관합니다.</td></tr>
        <tr><td>공단 계정 연동</td><td>계정 별칭, eTAS 아이디, 암호화된 비밀번호, 운행기록장치 종류</td><td>계정 변경·삭제 또는 서비스 탈퇴 시까지</td></tr>
        <tr><td>운행기록 변환·검사·전송</td><td>DTR·D20·TXT 원본과 파일명, 차량·운전자 식별정보, 운행시각·위치·속도 등 파일에 포함된 정보, 파일 크기·해시, 중복 접수 방지 키, 처리 결과</td><td>서버와 Windows의 원본은 작업 종료 즉시 파기(장애·재시도 시 최대 7일), 제출 이력은 90일</td></tr>
        <tr><td>기기 임시 백업</td><td>업로드할 운행기록 원본과 파일명</td><td>다음 달 이후 새 백업을 만들거나 앱에서 로그아웃·계정 삭제 시까지 보관합니다. 이용자가 따로 저장한 사본은 직접 관리합니다.</td></tr>
        <tr><td>업로드 오류 분석(선택)</td><td>해당 업로드의 백업 ZIP, 오류 코드, HTTP 상태, 발생 시각, 장치 종류, 제출 방식과 앱 버전</td><td>중계 서버는 전송 시도 후 임시 사본을 삭제합니다. Telegram과 개발자가 받은 사본은 진단을 마치면 별도로 삭제합니다.</td></tr>
        <tr><td>공단 결과 확인</td><td>공단 결과 조회용 인증 정보, 해당 제출의 전송 시각·처리 건수·상태</td><td>서버에서 암호화해 최대 7일 보관합니다. 제출 이력과 전송 프로그램의 집계는 90일 보관합니다.</td></tr>
        <tr><td>Android 결과 알림</td><td>알림을 허용하고 푸시를 구성한 경우 기기별 알림 토큰과 로그인 연결 정보</td><td>로그아웃, 로그인 만료, 사용 중지 또는 알림 설정 해제 시 연결을 중단합니다. 앱이 오프라인일 때 휴대폰 설정을 변경하면 서버 반영이 늦어질 수 있습니다.</td></tr>
      </tbody></table>
      <p>웹 문의 접수를 종료해 새 문의 정보를 수집하지 않습니다. 이전에 접수한 전화번호와 문의 내용 등은 접수일부터 90일이 지나면 서버에서 삭제합니다.</p>
      <p>관리자가 기존 기기를 계정에 연결하면 해당 기기에 등록된 공단 계정과 제출 이력을 앱에서 사용할 수 있습니다. 다른 기기에서 로그인하거나 로그아웃하면 기존 로그인은 해제됩니다. 관리자가 비밀번호를 재설정하거나 계정 사용을 중지해도 로그인이 해제됩니다. 사용 중지 후에도 계정 정보는 삭제 요청 전까지 보관합니다.</p>
      <p>Android USB 자동 업로드를 설정하면 USB 연결 시 사용자가 허용한 폴더의 운행기록을 서버에 보냅니다. ITR-100L과 GNC-2000의 TXT 파일은 기기에서 압축해 보냅니다. GNC-2000의 D20 파일도 여러 개면 압축합니다. 운행기록을 마케팅이나 프로파일링에 사용하지 않습니다.</p>
      <p>백업을 지원하는 앱은 업로드 직전에 선택한 원본 전체를 기기에 임시 백업합니다. Android에서 USB 초기화를 선택하면 모든 파일이 서버에 접수된 뒤 USB에서 백업과 일치하는 운행기록만 삭제하고 안전 제거를 요청합니다. 검사 전용 모드에서도 작동하며 공단의 최종 처리 결과를 기다리지 않습니다. 자동 초기화는 앱 설정에서 해제할 수 있습니다.</p></section>
      <section class="legal-section"><h2>3. 처리 근거와 공단 전송</h2><p>앱 계정 관리와 운행기록 제출에 필요한 정보는 이용자가 요청한 서비스 계약의 체결·이행을 위해 처리합니다. 개인위치정보가 포함될 수 있는 운행기록의 처리는 별도 동의를 받습니다.</p><p>이용자가 <strong>공단 전송</strong>을 켜고 제출한 경우 한국교통안전공단 eTAS에 운행기록과 계정 인증정보가 전송됩니다. 전송된 자료는 공단의 법령과 처리방침에 따라 관리되며, 서비스에서 공단 보관 자료를 대신 삭제할 수 없습니다.</p></section>
      <section class="legal-section"><h2>4. 외부 서비스와 국외 처리</h2><p>Android에서 앱 알림을 허용하고 Firebase Cloud Messaging이 설정된 경우, Google에 기기별 알림 토큰, 접수 ID와 성공·실패 구분을 전달해 알림을 보냅니다. Android 설정에서 알림을 거부하거나 끌 수 있고, 이 경우에도 앱에서 직접 내역을 볼 수 있습니다.</p><p>운영자 알림을 설정하면 Telegram Bot API를 통해 운영자의 개인 대화로 운행기록 처리 결과를 보냅니다. 알림에는 접수 ID, 처리 시각, 장치 유형, 파일 수, 검사·전송 건수, 처리 상태와 오류 코드가 포함됩니다. 처리 결과 알림에는 차량번호, 파일명, 운행 위치와 계정 정보를 포함하지 않습니다. </p>
      <p>업로드에 실패한 후 이용자가 별도로 동의해 <strong>개발자에게 오류 보내기</strong>를 요청하면 Telegram을 통해 개발자의 비공개 대화 또는 채널로 해당 백업과 오류 정보를 보냅니다. 일부 파일만 접수된 경우에도 이번에 선택한 원본 전체가 포함됩니다. 차량·운전자 식별정보와 과거 운행 위치가 포함될 수 있습니다. 오류 보고를 거부해도 운행기록을 제출할 수 있습니다. 앱 계정이나 기기 백업을 삭제해도 이미 전송한 사본은 자동으로 삭제되지 않습니다. 사본 삭제는 위 연락처로 요청할 수 있습니다.</p>
      <p>Google과 Telegram을 통한 처리 과정에서 정보가 국외에서 처리될 수 있습니다.</p><p>서버와 Windows 처리 환경은 운영자가 직접 관리합니다. 다른 알림·광고 등 외부 수탁자를 추가할 경우 수탁자·업무·보관 장소를 이 방침에 공개하고 필요한 절차를 먼저 완료합니다.</p></section>
      <section class="legal-section"><h2>5. 파기와 보호조치</h2><ul><li>앱 비밀번호와 세션 토큰은 서버에 단방향 해시로만 저장합니다. 공단 eTAS 비밀번호는 AES-256-GCM으로 암호화합니다.</li><li>앱의 세션 토큰은 iOS Keychain 또는 Android Keystore 기반 암호화 저장소에 보관합니다.</li><li>전송 구간은 HTTPS를 사용하고 서버와 Windows 에이전트는 운영 전 mTLS로 전환합니다.</li><li>원본 파일은 작업 종료 후 서버와 Windows VM에서 자동 삭제하며 변환 파일도 삭제합니다.</li><li>관리자 화면은 공개 메뉴에서 분리하고 내부망 허용목록, 비밀번호·TOTP·CSRF 방어를 함께 적용합니다.</li><li>보유기간이 지난 DB 기록과 파일은 복구하기 어렵게 파기합니다.</li></ul></section>
      <section class="legal-section"><h2>6. 이용자의 권리</h2><p>이용자는 개인정보 열람, 정정, 삭제, 처리정지 및 동의 철회를 요구할 수 있습니다. 앱 설정에서 <strong>앱 계정과 내 정보 삭제</strong>를 선택하면 앱 계정과 연결된 자료를 삭제합니다. 그 밖의 요청은 위 연락처로 보내주세요. 본인 확인 후 처리 결과를 안내합니다.</p></section>
      <section class="legal-section"><h2>7. 개인위치정보</h2><p>운행기록에는 과거 운행 위치가 포함될 수 있습니다. 처리 목적, 동의 철회와 권리행사 방법은 <a href="/location-terms"><strong>개인위치정보 처리 안내</strong></a>에서 별도로 확인할 수 있습니다.</p></section>
      <section class="legal-section"><h2>8. 변경 고지</h2><p>처리 항목·목적·보유기간 등 중요한 내용이 변경되면 시행 전에 앱과 홈페이지에서 알리고, 개인위치정보 처리 목적이 달라지는 경우 다시 동의를 받습니다.</p></section>
    </main>`,
  );
}

export function locationTermsPage(legal: LegalProfile): string {
  return publicPage(
    "개인위치정보 처리 안내",
    "운행기록에 포함될 수 있는 개인위치정보의 처리 목적과 이용자 권리를 안내합니다.",
    "location",
    `<main class="subpage wrap legal-document">
      <section class="subpage-title"><p class="eyebrow">LOCATION DATA</p><h1>개인위치정보 처리 안내</h1><p>시행일 ${LOCATION_TERMS_VERSION}</p></section>
      ${legalNotice(legal)}
      <section class="legal-section"><h2>1. 사업자 정보</h2><ul><li><strong>상호</strong> ${value(legal.operatorName)}</li><li><strong>대표자</strong> ${value(legal.representativeName)}</li><li><strong>주소</strong> ${value(legal.address)}</li><li><strong>전화</strong> ${value(legal.servicePhone)}</li><li><strong>보호책임자</strong> ${value(legal.privacyOfficer)} (${value(legal.privacyContact)})</li></ul></section>
      <section class="legal-section"><h2>2. 처리 내용과 목적</h2><p>앱은 이용자가 직접 선택한 운행기록 또는 Android에서 USB 연결 시 자동 업로드를 허용한 폴더의 운행기록을 서버에 보냅니다. 서버와 Windows 에이전트는 DTR·D20·TXT 파일에 포함된 과거 위치와 운행시각을 변환·검사합니다. 공단 전송을 켜면 한국교통안전공단 eTAS에 전송합니다. 실시간 위치를 추적하거나 광고·행동분석에 사용하지 않습니다.</p></section>
      <section class="legal-section"><h2>3. 보유기간</h2><p>서버와 Windows의 운행 원본과 변환 파일은 작업 종료 즉시 삭제합니다. 장애로 재시도가 필요한 원본도 접수 후 최대 7일을 넘기지 않습니다. 처리 성공·실패 건수 등 위치를 포함하지 않는 제출 이력은 90일 보관합니다.</p>
      <p>백업을 지원하는 앱은 업로드 직전 운행기록을 기기에 임시 백업합니다. 같은 달의 백업은 유지하고 다음 달 이후 새 백업을 만들면 이전 달의 백업을 삭제합니다. 앱에서 로그아웃하거나 계정을 삭제하면 기기 임시 백업을 모두 삭제합니다. 이용자가 따로 저장한 사본은 직접 관리합니다.</p></section>
      <section class="legal-section"><h2>4. 제3자 전송</h2><p>공단 전송을 선택한 때에만 한국교통안전공단에 운행기록을 전송합니다. 앱에서 검사 모드를 선택하면 공단으로 전송하지 않습니다. 이미 공단에 전송된 자료의 열람·삭제는 공단 절차에 따릅니다.</p>
      <p>업로드 실패 후 이용자가 오류 분석에 별도로 동의해 전송하면 해당 백업과 오류 정보를 개발자의 비공개 Telegram 대화 또는 채널로 보냅니다. 과거 운행 위치가 국외에서 처리될 수 있으며 전송을 거부해도 제출할 수 있습니다. 중계 서버는 전송 시도 후 임시 파일을 지우고 개발자는 진단을 마치면 받은 사본을 삭제합니다. 기기 백업을 삭제해도 Telegram 사본은 자동으로 삭제되지 않습니다. 삭제는 위 보호책임자에게 요청할 수 있습니다.</p></section>
      <section class="legal-section"><h2>5. 권리와 동의 철회</h2><p>이용자는 개인위치정보 처리 동의의 전부 또는 일부를 철회하고 처리 내역의 열람·고지를 요구할 수 있습니다. 동의를 철회하면 신규 제출은 중단되며 앱 설정에서 서버 보유 정보를 삭제할 수 있습니다.</p></section>
      <section class="legal-section"><h2>6. 차량 소유자·사업자의 책임</h2><p>앱 이용자가 운전자 본인이 아닌 운수회사·차량 소유자인 경우에는 해당 운전자에게 처리 목적과 항목을 알리고 적법한 처리 근거를 확보해야 합니다. 서비스 계약 시 개인정보 처리위탁 관계와 책임 범위를 별도 계약서로 정합니다.</p></section>
      <section class="legal-section"><h2>7. 출시 전 신고·등록 확인</h2><p>운영자는 서비스 구조가 위치정보사업 또는 위치기반서비스사업의 등록·신고 대상인지 관할 기관 또는 전문 법률가에게 확인하고, 해당하는 경우 영업 개시 전에 필요한 절차를 완료합니다.</p></section>
    </main>`,
  );
}

export function legalProfileComplete(legal: LegalProfile): boolean {
  return Object.values(legal).every((item) =>
    typeof item === "boolean" ? item : item.trim().length > 0,
  );
}

function legalNotice(legal: LegalProfile): string {
  return legalProfileComplete(legal)
    ? ""
    : '<p class="legal-warning"><strong>운영자 정보 설정 필요</strong> 운영자·대표자·주소·개인정보 보호책임자·연락처 등 필수 정보가 모두 설정되기 전에는 앱 로그인이 제한됩니다.</p>';
}

function processingRoleLabel(role: LegalProfile["processingRole"]): string {
  if (role === "DIRECT_CONTROLLER") return "운전자 또는 차주와 직접 이용계약";
  if (role === "B2B_PROCESSOR") return "운수회사와 개인정보 처리위탁 계약";
  return "";
}

function processingRoleDescription(legal: LegalProfile): string {
  const operator = `<strong>${value(legal.operatorName)}</strong>`;
  if (legal.processingRole === "DIRECT_CONTROLLER") {
    return `${operator}은 운전자 또는 차주와의 직접 이용계약에 따라 개인정보처리자로서 정보를 처리합니다.`;
  }
  if (legal.processingRole === "B2B_PROCESSOR") {
    return `${operator}은 운수회사가 적법하게 수집한 운행기록을 개인정보 처리위탁 계약에 따라 수탁자로서 처리합니다.`;
  }
  return `${operator}의 개인정보 처리 구조가 출시 전에 설정되어야 합니다.`;
}

function value(input: string): string {
  if (!input) return "출시 전 설정 필요";
  return input.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}
