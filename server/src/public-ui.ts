type PublicPage = "home" | "privacy" | "location";

export function homePage(): string {
  return publicPage(
    "운행기록 제출을 더 간단하게",
    "휴대폰에서 DTR·D20·TXT 운행기록을 접수하고 공단 eTAS 제출을 자동화합니다.",
    "home",
    `
      <main>
        <section class="hero wrap">
          <div class="hero-copy">
            <p class="eyebrow">ETAS SIMPLE UPLOAD</p>
            <h1>운행기록 제출,<br><span>더 짧고 확실하게.</span></h1>
            <p class="lead">관리자가 발급한 아이디와 비밀번호로 앱에 로그인하세요. Android에서 USB 폴더 접근을 허용하면 다음 연결부터 앱이 운행기록을 찾아 서버에 보냅니다.</p>
            <a class="button primary" href="#how-it-works">앱 사용 방법</a>
            <div class="chips" aria-label="지원 범위"><span>Android 베타</span><span>ECO DTG-1000</span><span>ITR-100L</span><span>GNC-2000</span></div>
          </div>
          <div class="phone-preview" aria-label="앱 처리 흐름 미리보기">
            <div class="preview-top"><span>ETAS 간편 제출</span><i></i></div>
            <strong>운행기록 보내기</strong>
            <div class="preview-card accent"><b>01</b><span>USB 연결<small>등록한 폴더에서 기록 찾기</small></span></div>
            <div class="preview-card"><b>02</b><span>자동 접수<small>DTR · D20 · TXT</small></span></div>
            <div class="preview-card"><b>03</b><span>기록 처리<small>검사 후 설정에 따라 공단 전송</small></span></div>
          </div>
        </section>

        <section class="section wrap" id="how-it-works">
          <div class="section-heading"><p class="eyebrow">HOW IT WORKS</p><h2>복잡한 PC 작업을 세 단계로</h2><p>기존 eTAS 제출 절차는 그대로 사용하면서 반복되는 파일 처리와 화면 조작을 자동화합니다.</p></div>
          <div class="feature-grid">
            <article><span class="step">1</span><h3>계정 연결</h3><p>관리자가 발급한 앱 계정으로 로그인한 뒤 공단 eTAS 계정을 연결하고 운행기록장치 종류를 선택하세요.</p></article>
            <article><span class="step">2</span><h3>USB 연결</h3><p>ECO DTG-1000은 DTR, GNC-2000은 D20 또는 표준 TXT, ITR-100L은 DATA 폴더의 TXT를 읽습니다. 앱이 TXT 운행기록을 기기에서 압축해 보냅니다.</p></article>
            <article><span class="step">3</span><h3>자동 처리</h3><p>DTR과 D20은 변환 후 검사하고 표준 TXT는 바로 검사합니다. 공단 전송을 켜면 검사 후 eTAS로 전송합니다. 앱의 업로드 내역에서 처리 결과를 확인하세요.</p></article>
          </div>
        </section>

        <section class="section contrast">
          <div class="wrap split">
            <div><p class="eyebrow">FOR DRIVERS</p><h2>전송 범위는 직접 선택하세요</h2><p>설정에서 ‘공단 전송 사용’을 끄면 서버에서 변환과 검사까지만 진행합니다. 켜면 검사를 마친 기록을 공단 eTAS에 자동으로 제출합니다.</p></div>
            <ul class="check-list"><li>공단 계정은 휴대폰에 저장하지 않음</li><li>USB 없이 파일이나 폴더 직접 선택 가능</li><li>Android에서 공단 제출 결과 알림 지원</li><li>광고나 복잡한 메뉴 없이 제출에 집중</li></ul>
          </div>
        </section>
      </main>
    `,
  );
}

export const PUBLIC_STYLES = `
:root{font-family:Pretendard,"Noto Sans KR",system-ui,-apple-system,BlinkMacSystemFont,sans-serif;color:#14251e;background:#f7f8f5;--green:#116149;--green-dark:#0b4434;--mint:#dff1e9;--blue:#2388ee;--paper:#fff;--line:#dce4df;--muted:#63736a;--shadow:0 18px 55px rgba(20,61,45,.1)}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;min-width:320px;background:radial-gradient(circle at 85% 3%,#dff2e9 0,transparent 28%),#f7f8f5}a{color:inherit;text-decoration:none}button{font:inherit}.wrap{width:min(1120px,calc(100% - 40px));margin-inline:auto}.site-header{position:sticky;z-index:20;top:0;border-bottom:1px solid rgba(220,228,223,.8);background:rgba(247,248,245,.86);backdrop-filter:blur(18px)}.header-inner{display:flex;align-items:center;justify-content:space-between;min-height:74px}.logo{display:flex;align-items:center;gap:10px;font-weight:900;letter-spacing:-.03em}.logo-mark{display:grid;place-items:center;width:40px;height:40px;border-radius:13px;color:#fff;background:linear-gradient(145deg,#31bde9,#2475ef);box-shadow:0 8px 18px rgba(35,136,238,.22);font-size:.8rem;letter-spacing:-.03em}.site-nav{display:flex;align-items:center;gap:6px}.site-nav a{padding:10px 13px;border-radius:12px;color:#52635a;font-size:.9rem;font-weight:750}.site-nav a:hover,.site-nav a.active{color:var(--green);background:var(--mint)}.menu-button{display:none;border:0;background:transparent;font-size:1.5rem}.hero{display:grid;grid-template-columns:minmax(0,1.16fr) minmax(320px,.84fr);align-items:center;gap:70px;min-height:700px;padding-block:80px}.eyebrow{margin:0 0 10px;color:var(--green);font-size:.76rem;font-weight:900;letter-spacing:.13em}.hero h1,.subpage-title h1{margin:0;letter-spacing:-.065em;line-height:1.06}.hero h1{font-size:clamp(3rem,7vw,5.6rem)}.hero h1 span{color:var(--green)}.lead{max-width:650px;margin:25px 0 31px;color:var(--muted);font-size:clamp(1.03rem,2vw,1.22rem);line-height:1.75}.button{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:13px 21px;border:1px solid transparent;border-radius:15px;font-weight:850;cursor:pointer}.button.primary{color:#fff;background:var(--green);box-shadow:0 10px 24px rgba(17,97,73,.2)}.button.primary:hover{background:var(--green-dark)}.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:25px}.chips span{padding:7px 10px;border:1px solid var(--line);border-radius:999px;color:#66766d;background:rgba(255,255,255,.6);font-size:.76rem;font-weight:700}.phone-preview{justify-self:center;width:min(100%,370px);padding:25px;border:1px solid #d5e1da;border-radius:38px;background:#fff;box-shadow:var(--shadow)}.preview-top{display:flex;justify-content:space-between;color:var(--green);font-size:.75rem;font-weight:850;letter-spacing:.08em}.preview-top i{width:10px;height:10px;border-radius:50%;background:#31a675;box-shadow:0 0 0 5px #def2e9}.phone-preview>strong{display:block;margin:9px 0 28px;font-size:1.65rem;letter-spacing:-.05em}.preview-card{display:flex;align-items:center;gap:14px;margin-top:10px;padding:17px;border:1px solid var(--line);border-radius:18px}.preview-card.accent{color:white;border-color:var(--green);background:var(--green)}.preview-card b{display:grid;place-items:center;width:42px;height:42px;border-radius:13px;background:#edf6f2}.preview-card.accent b{color:var(--green);background:white}.preview-card span{display:grid;gap:4px;font-weight:850}.preview-card small{color:var(--muted);font-weight:600}.preview-card.accent small{color:#cfe5dc}.section{padding-block:105px}.section-heading{max-width:700px;margin-bottom:40px}.section-heading h2,.split h2{margin:0;font-size:clamp(2rem,4vw,3rem);letter-spacing:-.055em}.section-heading>p:last-child,.split>div>p:last-child{color:var(--muted);line-height:1.7}.feature-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.feature-grid article{min-height:250px;padding:27px;border:1px solid var(--line);border-radius:24px;background:var(--paper);box-shadow:0 8px 28px rgba(31,59,46,.05)}.step{display:grid;place-items:center;width:43px;height:43px;border-radius:14px;color:var(--green);background:var(--mint);font-weight:900}.feature-grid h3{margin:35px 0 10px;font-size:1.3rem}.feature-grid p{margin:0;color:var(--muted);line-height:1.65}.contrast{background:#102b22;color:white}.split{display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:80px}.contrast .eyebrow{color:#7ed3b4}.contrast .split>div>p:last-child{color:#b7c9c1}.check-list{display:grid;gap:11px;margin:0;padding:0;list-style:none}.check-list li{position:relative;padding-left:28px;line-height:1.55}.check-list li:before{content:"✓";position:absolute;left:0;color:#6fd0ad;font-weight:900}.site-footer{border-top:1px solid var(--line);background:#fff}.footer-inner{display:flex;justify-content:space-between;gap:30px;padding-block:35px;color:var(--muted);font-size:.82rem}.footer-links{display:flex;gap:18px}.subpage{padding-block:85px 110px}.subpage-title{max-width:760px;margin-bottom:45px}.subpage-title h1{font-size:clamp(2.5rem,6vw,4.5rem)}.subpage-title>p:last-child{color:var(--muted);font-size:1.08rem;line-height:1.7}@media(max-width:780px){.wrap{width:min(100% - 28px,1120px)}.site-nav{display:none}.site-nav.open{position:absolute;top:65px;right:14px;display:grid;width:210px;padding:8px;border:1px solid var(--line);border-radius:16px;background:#fff;box-shadow:var(--shadow)}.menu-button{display:block}.hero{grid-template-columns:1fr;gap:50px;min-height:auto;padding-block:65px}.hero h1{font-size:clamp(2.8rem,14vw,4.5rem)}.phone-preview{width:min(100%,390px)}.section{padding-block:78px}.feature-grid,.split{grid-template-columns:1fr}.split{gap:45px}.footer-inner{align-items:flex-start;flex-direction:column}.subpage{padding-block:60px 85px}.subpage-title{margin-bottom:30px}}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}
.legal-document{max-width:900px}.legal-meta{margin:12px 0 35px;color:var(--muted)}.legal-section{margin:18px 0;padding:26px;border:1px solid var(--line);border-radius:22px;background:#fff}.legal-section h2{margin:0 0 14px;font-size:1.35rem}.legal-section h3{margin:22px 0 8px}.legal-section p,.legal-section li{color:#53645b;line-height:1.7}.legal-section table{width:100%;border-collapse:collapse;font-size:.9rem}.legal-section th,.legal-section td{padding:12px;border:1px solid var(--line);vertical-align:top;text-align:left;white-space:normal}.legal-section th{background:#edf5f1}.legal-warning{padding:16px;border-radius:14px;color:#783e20;background:#fff0dd}.footer-links{flex-wrap:wrap}@media(max-width:620px){.legal-section{padding:19px;overflow-x:auto}.legal-section table{min-width:620px}}
`;

export const PUBLIC_SCRIPT = `
const menu=document.querySelector('#menu-button');const nav=document.querySelector('#site-nav');menu?.addEventListener('click',()=>{const open=nav?.classList.toggle('open')||false;menu.setAttribute('aria-expanded',String(open))});
`;

export function publicPage(title: string, description: string, active: PublicPage, body: string): string {
  const nav = (key: PublicPage, href: string, label: string) => `<a href="${href}"${active === key ? ' class="active" aria-current="page"' : ""}>${label}</a>`;
  return `<!doctype html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="description" content="${description}"><title>${title} · eTAS 간편 제출</title><link rel="stylesheet" href="/site/styles.css"><script src="/site/app.js" defer></script></head><body><header class="site-header"><div class="header-inner wrap"><a class="logo" href="/"><span class="logo-mark">ET</span><span>eTAS 간편 제출</span></a><button id="menu-button" class="menu-button" type="button" aria-label="메뉴 열기" aria-expanded="false">☰</button><nav id="site-nav" class="site-nav" aria-label="주 메뉴">${nav("home", "/", "서비스 소개")}${nav("privacy", "/privacy", "개인정보처리방침")}${nav("location", "/location-terms", "개인위치정보 처리 안내")}</nav></div></header>${body}<footer class="site-footer"><div class="footer-inner wrap"><div><strong>eTAS 간편 제출</strong><p>운행기록 제출 자동화 서비스 · Android 베타</p></div><div class="footer-links"><a href="/privacy">개인정보처리방침</a><a href="/location-terms">개인위치정보 처리 안내</a></div></div></footer></body></html>`;
}
