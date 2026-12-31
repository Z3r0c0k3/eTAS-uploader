# GitHub Releases로 Android 앱 업데이트하기

앱 ID는 `kr.zerocoke.etasuploader`다. [워크플로](../.github/workflows/android-release.yml)는 `vX.Y.Z` 형태의 새 태그를 푸시하면 테스트와 빌드, 서명, 공개 릴리스 생성을 순서대로 실행한다. 앱에는 GitHub 인증 정보가 들어가지 않는다.

## 공개 저장소에서 빌드와 배포

소스 관리, Actions 빌드와 [릴리스](https://github.com/Z3r0c0k3/eTAS-uploader/releases)는 모두 [Z3r0c0k3/eTAS-uploader](https://github.com/Z3r0c0k3/eTAS-uploader)에서 진행한다. 워크플로는 현재 저장소의 태그를 확인하고 기본 `GITHUB_TOKEN`으로 같은 저장소에만 배포한다. Android 앱도 빌드한 저장소에서 업데이트를 확인한다.

릴리스를 준비하기 전에 `origin`이 위 공개 저장소를 가리키는지 확인하고 `main`에서 `git pull --ff-only origin main`을 실행한다.

[Firebase 결과 알림](10-result-notifications.md)을 사용할 때는 Android 설정 파일도 빌드 전에 등록한다. 설정이 없으면 백그라운드 조회 방식으로 알림을 제공한다.

## 최초 한 번 준비할 서명 키

이미 배포한 앱을 업데이트할 때는 같은 키로 서명한다. 서명이 다르면 앱을 덮어쓸 수 없다. 앱을 지우면 로그인 정보, USB 폴더 권한과 임시 백업이 사라지므로 필요한 [백업 사본](../app/README.md)을 먼저 저장하고 앱 ID와 재로그인 방법을 확인한다.

처음 배포하고 기존 키가 없을 때만 다음 예시를 사용한다. 개인 키와 비밀번호는 소스 저장소 밖에 생성하고 각각 안전한 곳에 백업한다. `keytool`은 JDK 21에 포함된다.

```powershell
$store = Join-Path $HOME '.android\etas-release.p12'
if (Test-Path -LiteralPath $store) { throw '키스토어가 이미 있습니다.' }
keytool -genkeypair -keystore $store -storetype PKCS12 -alias etas -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=eTAS Uploader'
```

소스 저장소의 **Settings → Secrets and variables → Actions → Secrets**에 아래 네 값을 등록한다. GitHub CLI로 등록할 때는 저장소 루트에서 다음 명령을 실행한다. 같은 PKCS12 비밀번호를 두 번 입력한다. 기존 키스토어를 사용하는 경우 파일 경로와 별칭, 키 비밀번호를 실제 값에 맞춘다.

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes($store)) | gh secret set ANDROID_KEYSTORE_BASE64
'etas' | gh secret set ANDROID_KEY_ALIAS
gh secret set ANDROID_KEYSTORE_PASSWORD
gh secret set ANDROID_KEY_PASSWORD
```

서명 키를 출력하거나 APK에 넣지 않는다. `v*` 태그 생성 권한과 워크플로 변경 권한을 신뢰할 수 있는 배포 담당자에게만 허용한다. 빌드와 서명은 별도 러너에서 실행되며 키 파일은 서명 단계에서만 복원하고 종료 시 삭제한다.

## 태그 하나로 배포하기

1. [app/package.json](../app/package.json)의 `version`과 `androidVersionCode`를 함께 올린다. 앱은 숫자 코드로 새 버전을 판단한다.
2. 앱과 워크플로가 들어간 커밋을 검토하고 공개 저장소의 `main`에 반영한다. 해당 커밋에서 앱 버전에 맞는 새 태그를 만든다.

```sh
version=$(node -p "require('./app/package.json').version") &&
git tag "v$version" && git push origin "refs/tags/v$version"
```

3. **Actions → Android release**에서 성공을 확인한다. [검증 스크립트](../.github/scripts/android-release.mjs)는 태그, 패키지명, 디버그 여부와 버전을 확인한다. 이전 정식 릴리스에 버전 정보가 있으면 더 큰 `androidVersionCode`를 요구한다. 같은 태그의 릴리스나 초안이 존재하면 덮어쓰지 않는다.
4. **Releases**에서 `eTAS-uploader.apk`와 `android-update.json`이 함께 공개됐는지 확인한다. 첫 사용자는 이 APK를 직접 설치한다. 이 배포 저장소의 최신 정식 릴리스에는 두 파일을 항상 함께 둔다. 앱에 변경이 없는 서버 릴리스는 최신 정식 릴리스로 지정하지 않는다.

## 사용자 화면과 예외

- 앱이 열리면 [최신 릴리스의 파일 주소](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)에서 `android-update.json`만 요청한다. 앱이 실행 중이면 마지막 확인에서 6시간이 지난 뒤 다시 화면에 돌아올 때 재확인한다. 설정의 **업데이트 확인**은 즉시 조회한다. 자동 확인이 실패해도 운행기록 제출은 계속된다.
- 새 버전에서 **업데이트**를 누르면 해당 태그에 고정된 APK를 다운로드한다. 파일 크기, SHA-256, 앱 ID, 버전 이름과 코드, 설치된 앱과의 서명 일치를 검사한다. 외부 URL을 버전 정보에서 읽지 않는다. 설치 화면은 USB 업로드와 동시에 열지 않는다.
- [Android 설치 권한](https://developer.android.com/distribute/marketing-tools/alternative-distribution)이 없으면 시스템 설정으로 연결한다. 허용하고 돌아와 최종 설치를 승인한다. 기기 정책에 따라 설치가 제한될 수 있다.
- **서명이 다릅니다**가 표시되면 [기존 서명 키](https://developer.android.com/studio/publish/app-signing)와 배포 키를 먼저 대조한다. 앱은 서명이 다른 파일이나 같은 버전, 낮은 버전을 설치하지 않는다. 이전 기능으로 되돌릴 때도 버전 코드를 올려 다시 배포한다.
- 이 기능은 Android APK 전용이다. iOS와 웹 화면에는 설치 버튼이 노출되지 않는다.
