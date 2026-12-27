# eTAS Android/iOS 앱

## 운행기록 보내기

1. 처음 한 번 차량번호 뒤 4자리와 제품 키로 등록하고 개인정보 안내를 확인한다. 설정에서 공단 계정과 운행기록장치를 선택한다. 기기당 계정 하나를 연결할 수 있다.
2. 공단 제출까지 자동으로 진행하려면 등록할 때 또는 설정에서 **공단 전송 사용**을 켠다. 신규 기기는 기본적으로 검사 전용이며 기존 기기의 선택은 유지된다.
3. Android에 USB를 연결한다. 시스템이 앱을 묻는 경우 이 앱을 선택하고 기본 앱 지정을 허용한다. 첫 연결에서 ITR은 `DATA`, ECO와 GNC는 원본이 있는 폴더에 읽기 권한을 준다. 이미 연결한 경우 분리했다가 다시 꽂거나 직접 선택한다.
4. 같은 장치와 폴더를 다시 연결하면 앱 실행 및 서버 접수가 자동으로 진행된다. **서버 접수 안내**가 나올 때까지 앱을 열어 두고 USB를 연결해 둔다. 공단에서 최종 처리하는 작업은 이후에도 진행될 수 있다.

USB 호스트와 기본 앱 연결을 지원하는 Android 기기에서 자동 실행한다. 권한이 사라졌거나 계정 정보가 바뀌었거나 USB 저장장치가 여러 개 연결된 경우에는 폴더를 다시 선택한다. 설정에서 저장한 폴더 권한을 해제할 수 있다. iOS·웹과 Android의 직접 선택 버튼은 파일이나 폴더를 선택하는 즉시 전송한다.

- ITR-100L은 `DATA` 아래의 TXT만 재귀적으로 수집하고 날짜별 디렉터리를 제거해 ZIP 하나로 전송한다. GNC-2000의 여러 D20도 같은 방식으로 묶는다. 원본 파일명과 내용을 유지하며 USB에는 쓰지 않는다.
- 같은 이름으로 내용도 동일한 파일은 한 번만 넣는다. 이름이 같은데 내용이 다르면 덮어쓰지 않고 제출을 중단한다. 최대 2,000개, 원본 총 512 MiB까지 처리한다. 서버 설정에 따라 한도가 더 낮을 수 있다.
- 동일 기기·계정·장치·모드의 동일 파일 또는 동일한 전체 묶음은 서버가 제출 정보를 보관하는 동안 기존 접수를 사용한다. 일부 파일이 추가되면 새 묶음이 된다.
- 앱에는 제출 이력이나 공단 결과 조회 화면이 없다. 공단 비밀번호는 앱에 저장하지 않는다. 기기 토큰은 네이티브 보안 저장소에, 나머지 설정은 Capacitor Preferences에 저장한다.

## Android 업데이트

앱을 열면 기본적으로 [eTAS-uploader 공개 릴리스](https://github.com/Z3r0c0k3/eTAS-uploader/releases)에서 새 버전을 확인한다. 다른 저장소를 사용하려면 빌드할 때 환경변수 `ANDROID_RELEASE_REPOSITORY`에 `owner/repo`를 지정한다. **업데이트**를 누르고 Android 설치 화면에서 승인한다. 나중에 설치하려면 설정의 **업데이트 확인**을 사용한다. 앱 업데이트를 확인할 수 없어도 운행기록은 제출할 수 있다.

배포용 APK는 [GitHub Actions 배포 안내](../docs/09-android-updates.md)에 따라 같은 서명 키로 빌드한다. 처음 설치할 때부터 배포용 APK를 사용한다.

## 개발 및 Android 디버그 빌드

Node.js 22.13 이상, pnpm, JDK 21, Android SDK Platform 36 및 Build-Tools 35.0.0이 필요하다. `app` 디렉터리에서 실행한다.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm android:apk
```

마지막 명령은 TypeScript와 Vite 빌드, Capacitor 동기화, Gradle 디버그 APK 생성과 Android 단위 테스트를 실행한다. 결과는 `android/app/build/outputs/apk/debug/app-debug.apk`다. Windows에서는 `%LOCALAPPDATA%\Android\eTAS-tools\jdk-21.*`와 기본 SDK 경로 `%LOCALAPPDATA%\Android\Sdk`를 사용할 수 있다. 그 외에는 `JAVA_HOME`과 `ANDROID_HOME`을 지정한다. Android 프로젝트는 저장소에 포함되어 있다.

iOS 빌드는 macOS의 Xcode에서 App 타깃의 **Signing & Capabilities**를 열고 본인의 개발자 팀을 선택한다.

웹 개발은 `pnpm dev`로 실행하고 서버에서 `http://localhost:5173` CORS를 허용한다. 앱 기본 주소는 `https://etas.zerocoke.kr`이며 Android cleartext HTTP는 비활성화되어 있다. `config.example.env`에 있는 `VITE_AD_SUBMIT_*`는 제출 화면의 선택 사항이다. 서버 관리자 키는 앱에 넣지 않는다.
