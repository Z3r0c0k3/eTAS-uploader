#!/usr/bin/env python3
"""
DTR2Txt - DTR 파일을 텍스트로 변환하는 프로그램
교통안전공단 디지털 운행기록계 파일 변환 도구
"""

import struct
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path
from typing import BinaryIO, List, Dict, Optional, Tuple


class DTRStructures:
    """DTR 파일의 구조체 정의"""

    # 헤더 타입 상수
    HEAD_D = 0xDDDDDDDD  # -572662307
    HEAD_A = 0xAAAAAAAA
    FOOT = 0xCCCCCCCC
    EVENT = 0xBBBBBBBB
    TPMS = 0xEEEEEEEE

    @staticmethod
    def parse_head(data: bytes) -> Dict:
        """HEAD 구조체 파싱 (256 bytes)"""
        if len(data) < 256:
            raise ValueError("HEAD 데이터가 너무 짧습니다")

        return {
            'stType': struct.unpack('<I', data[0:4])[0],
            'Time': list(data[4:10]),  # [년, 월, 일, 시, 분, 초]
            'CarLicense': data[10:22],
            'DriverName': data[22:32],
            'DriverCode': data[32:50],
            'VehicleIDNumber': data[50:67],
            'CompanyName': data[67:79],
            'CorporateRegisterationNumber': data[79:89],
            'DTGModel': data[89:109],
            'RegModelNum': data[109:119],
            'Serial': data[119:133],
            'KFactor': data[133:135],
            'RPMFactor': data[135],
            'VehicleType': data[137],
            'Changer': data[140:150],
            'BeforeHWKey': data[150:163],
            'BeforeTime': data[163:169],
            'BeforeKFactor': data[169:171],
            'BeforeRPMFactor': data[171]
        }

    @staticmethod
    def parse_data(data: bytes) -> Dict:
        """DATA 구조체 파싱 (16 bytes)"""
        if len(data) < 16:
            raise ValueError("DATA 블록이 너무 짧습니다")

        return {
            'carSpeed': data[0],
            'carRpm': struct.unpack('<H', data[1:3])[0],
            'extInput': data[3],
            'devStat': struct.unpack('<H', data[4:6])[0],
            'accelerationX': data[6],
            'gpsX': data[7:10],
            'accelerationY': data[10],
            'gpsY': data[11:14],
            'direction': struct.unpack('<H', data[14:16])[0]
        }

    @staticmethod
    def parse_foot(data: bytes) -> Dict:
        """FOOT 구조체 파싱 (256 bytes)"""
        if len(data) < 256:
            raise ValueError("FOOT 데이터가 너무 짧습니다")

        return {
            'stType': struct.unpack('<I', data[0:4])[0],
            'TotalDist': struct.unpack('<I', data[4:8])[0],
            'TotalTime': struct.unpack('<I', data[8:12])[0],
            'TotalFuel': struct.unpack('<I', data[12:16])[0],
            'IGNDist': struct.unpack('<I', data[16:20])[0],
            'IGNTime': struct.unpack('<I', data[20:24])[0],
            'IGNFuel': struct.unpack('<I', data[24:28])[0],
            'eventCount': data[28],
            'tpmsCount': struct.unpack('<H', data[29:31])[0],
            'DayDist': struct.unpack('<I', data[40:44])[0],
            'crc_check': struct.unpack('<H', data[254:256])[0]
        }


class DTRDecryptor:
    """DTR 파일 암호화/복호화 처리"""

    @staticmethod
    def calculate_key(filename: str) -> int:
        """파일명으로부터 암호화 키 계산"""
        if not filename.startswith('E'):
            return 0

        # 파일명의 처음 38바이트로 키 계산
        key_bytes = filename[:38].encode('ascii')
        key = sum(key_bytes) & 0xFF
        return key if key != 0 else 1

    @staticmethod
    def decrypt_block(data: bytes, key: int) -> bytes:
        """데이터 블록 복호화 (XOR)"""
        if key == 0:
            return data

        key_byte = key & 0xFF
        return bytes(b ^ key_byte for b in data)


class DTR2TxtConverter:
    """DTR 파일을 텍스트로 변환하는 메인 클래스"""

    def __init__(self, dtr_file_path: str, output_dir: str = None):
        self.dtr_file_path = Path(dtr_file_path)
        self.output_dir = Path(output_dir) if output_dir else self.dtr_file_path.parent / "eTAS"

        # 암호화 키 계산
        filename = self.dtr_file_path.stem
        self.encryption_key = DTRDecryptor.calculate_key(filename)
        self.is_encrypted = (self.encryption_key != 0)

        # 상태 변수
        self.base_total_distance = 0.0
        self.base_daily_distance = 0.0
        self.move_distance = 0.0
        self.move_distance_day = 0.0
        self.first_trip_distance = 0
        self.pre_last_sum_dist = 0.0
        self.pre_last_day_dist = 0.0
        self.is_first_trip = True
        self.is_open_file = True

        # 차량 정보
        self.car_license = ""
        self.driver_code = ""
        self.dtg_model = ""
        self.vehicle_id = ""
        self.day_str = ""
        self.time_str = ""

    def process_file(self) -> bool:
        """DTR 파일 처리 메인 함수"""
        if not self.dtr_file_path.exists():
            print(f"오류: 파일을 찾을 수 없습니다: {self.dtr_file_path}")
            return False

        print(f"DTR 파일 변환 시작: {self.dtr_file_path.name}")
        print(f"암호화 상태: {'암호화됨' if self.is_encrypted else '평문'}")
        if self.is_encrypted:
            print(f"암호화 키: {self.encryption_key}")

        # 출력 디렉토리 생성
        self.output_dir.mkdir(parents=True, exist_ok=True)

        with open(self.dtr_file_path, 'rb') as f:
            # 파일 구조 분석
            file_index = self._analyze_file_structure(f)

            if not file_index:
                print("오류: 유효한 HEAD와 FOOT를 찾을 수 없습니다")
                return False

            # 각 세그먼트 처리
            for idx, segment in enumerate(file_index):
                if segment['type'] in ['HEAD_D', 'HEAD_A']:
                    print(f"\n세그먼트 {idx + 1} 처리 중...")
                    self._process_segment(f, segment, file_index, idx)

        print(f"\n변환 완료! 출력 디렉토리: {self.output_dir}")
        return True

    def _analyze_file_structure(self, f: BinaryIO) -> List[Dict]:
        """파일 구조 분석 (HEAD, FOOT 위치 파악)"""
        file_index = []
        f.seek(0, 2)  # 파일 끝으로
        file_size = f.tell()
        f.seek(0, 0)  # 파일 시작으로

        print(f"파일 크기: {file_size} bytes")
        print("파일 구조 분석 중...")

        pos = 0
        segment_count = 0

        while pos < file_size:
            f.seek(pos)
            header = f.read(4)

            if len(header) < 4:
                break

            # 암호화된 경우 복호화
            if self.is_encrypted:
                header = DTRDecryptor.decrypt_block(header, self.encryption_key)

            marker = struct.unpack('<I', header)[0]

            segment_type = None
            if marker == DTRStructures.HEAD_D:
                segment_type = 'HEAD_D'
            elif marker == DTRStructures.HEAD_A:
                segment_type = 'HEAD_A'
            elif marker == DTRStructures.FOOT:
                segment_type = 'FOOT'
            elif marker == DTRStructures.EVENT:
                segment_type = 'EVENT'
            elif marker == DTRStructures.TPMS:
                segment_type = 'TPMS'

            if segment_type:
                file_index.append({
                    'type': segment_type,
                    'position': pos,
                    'size': 256 if segment_type in ['HEAD_D', 'HEAD_A', 'FOOT'] else 16
                })
                segment_count += 1
                print(f"  {segment_type:8s} at 0x{pos:08X}")

            pos += 256 if marker in [DTRStructures.HEAD_D, DTRStructures.HEAD_A,
                                      DTRStructures.FOOT] else 16

        print(f"총 {segment_count}개 세그먼트 발견")
        return file_index

    def _process_segment(self, f: BinaryIO, head_segment: Dict,
                         file_index: List[Dict], current_idx: int):
        """HEAD-FOOT 세그먼트 처리"""

        # FOOT 찾기
        foot_segment = None
        if current_idx + 1 < len(file_index):
            next_seg = file_index[current_idx + 1]
            if next_seg['type'] == 'FOOT':
                foot_segment = next_seg

        if not foot_segment:
            print("  경고: FOOT를 찾을 수 없습니다")
            return

        # HEAD 읽기
        f.seek(head_segment['position'])
        head_data = f.read(256)
        if self.is_encrypted:
            head_data = DTRDecryptor.decrypt_block(head_data, self.encryption_key)

        head = DTRStructures.parse_head(head_data)

        # FOOT 읽기
        f.seek(foot_segment['position'])
        foot_data = f.read(256)
        if self.is_encrypted:
            foot_data = DTRDecryptor.decrypt_block(foot_data, self.encryption_key)

        foot = DTRStructures.parse_foot(foot_data)

        # 차량 정보 추출
        self._extract_vehicle_info(head, foot)

        # 출력 파일 생성
        output_file = self._create_output_file(head, foot)
        if not output_file:
            return

        # DATA 블록 처리
        data_start = head_segment['position'] + 256
        data_end = foot_segment['position']

        self._process_data_blocks(f, data_start, data_end, head, foot, output_file)

        output_file.close()
        print(f"  파일 생성: {output_file.name}")

    def _extract_vehicle_info(self, head: Dict, foot: Dict):
        """차량 정보 추출"""
        # 시간 정보
        time_data = head['Time']
        year = time_data[0] + 2000
        month, day, hour, minute, second = time_data[1:6]

        dt = datetime(year, month, day, hour, minute, second)
        self.time_str = dt.strftime("%y%m%d%H%M%S00")
        self.day_str = dt.strftime("%y%m%d")

        # 차량번호
        car_license_bytes = bytes(b for b in head['CarLicense'] if b >= 0x20)
        self.car_license = car_license_bytes.decode('euc-kr', errors='ignore').strip()

        # 운전자 코드
        driver_code_bytes = bytes(b if b >= 0x20 else 0x30 for b in head['DriverCode'])
        self.driver_code = driver_code_bytes.decode('ascii', errors='ignore').strip()

        # DTG 모델
        self.dtg_model = bytes(head['DTGModel']).decode('ascii', errors='ignore').strip()

        # 차대번호
        self.vehicle_id = bytes(head['VehicleIDNumber']).decode('ascii', errors='ignore').strip()

        # 거리 계산
        if head['VehicleIDNumber'][0] == 87 and head['VehicleIDNumber'][1] == 77:  # 'WM'
            # 특정 모델 처리
            total_dist = foot['TotalDist']
            self.base_total_distance = float(total_dist)
            self.base_daily_distance = 0.0
        else:
            # 일반 모델
            ign_dist = foot['IGNDist'] / 10
            total_dist = foot['TotalDist'] - ign_dist
            self.base_total_distance = float(total_dist)

            if 'DayDist' in foot and foot['DayDist'] > 0:
                self.base_daily_distance = float(foot['DayDist'] / 10 - ign_dist)
            else:
                self.base_daily_distance = 0.0

    def _create_output_file(self, head: Dict, foot: Dict) -> Optional[BinaryIO]:
        """출력 파일 생성"""
        # 파일명 생성
        filename = f"{self.car_license}_{self.day_str}.txt"
        filepath = self.output_dir / filename

        try:
            output = open(filepath, 'w', encoding='utf-8')

            # 헤더 정보 쓰기
            output.write(f"{self.dtg_model}\n")
            output.write(f"{self.vehicle_id}\n")

            # 차종 코드
            vehicle_type = self._get_vehicle_type(head['VehicleType'])
            output.write(f"{vehicle_type:02d}\n")

            # 차량번호 (12자리)
            output.write(f"{self.car_license:12s}\n")

            # 사업자번호 (10자리)
            corp_num = bytes(head['CorporateRegisterationNumber']).decode('ascii', errors='ignore')
            corp_num = ''.join(c if c >= ' ' else '0' for c in corp_num)
            output.write(f"{corp_num:10s}\n")

            # 운전자 코드 (18자리)
            output.write(f"{self.driver_code:18s}\n")

            return output
        except Exception as e:
            print(f"  오류: 출력 파일 생성 실패: {e}")
            return None

    def _get_vehicle_type(self, type_code: int) -> int:
        """차종 코드 변환"""
        vehicle_types = {
            0x11: 1,  # 승용
            0x12: 2,  # 승합
            0x13: 3,  # 화물
            0x14: 4,  # 특수
            0x15: 5,  # 이륜
        }
        return vehicle_types.get(type_code, 0)

    def _process_data_blocks(self, f: BinaryIO, start: int, end: int,
                            head: Dict, foot: Dict, output: BinaryIO):
        """DATA 블록들 처리"""
        f.seek(start)

        # 시간 계산
        time_data = head['Time']
        year = time_data[0] + 2000
        month, day, hour, minute, second = time_data[1:6]
        current_time = datetime(year, month, day, hour, minute, second)

        block_count = 0
        pos = start

        while pos < end:
            data_block = f.read(16)
            if len(data_block) < 16:
                break

            # 암호화된 경우 복호화
            if self.is_encrypted:
                data_block = DTRDecryptor.decrypt_block(data_block, self.encryption_key)

            try:
                data = DTRStructures.parse_data(data_block)
            except:
                pos += 16
                continue

            # 유효한 데이터인지 확인
            if data['carSpeed'] == 0xFF:
                pos += 16
                continue

            # 출력 라인 생성
            line = self._format_data_line(data, current_time, foot)
            if line:
                output.write(line + '\n')
                block_count += 1

            # 1초씩 증가
            current_time += timedelta(seconds=1)
            pos += 16

        print(f"  {block_count}개 데이터 블록 처리 완료")

    @staticmethod
    def _format_accel(raw_byte: int) -> str:
        """가속도 1바이트 → '±NNN.N' (DTR2Txt.exe 0x40432f~ 복원 공식)

        raw_byte(0~255)를 부호 있는 8비트로 해석하여 크기 m을 구하고,
        exe와 동일한 곱셈 순서 ((m*0.072)*9.8)*10.0 후 절삭(truncate)하여 tenths를 얻는다.
        exe는 cvttsd2si(0 방향 절삭)를 쓰므로 int()와 일치한다.
        """
        if raw_byte < 0x80:
            sign, m = '+', raw_byte
        else:
            sign, m = '-', 0x100 - raw_byte
        tenths = int(((m * 0.072) * 9.8) * 10.0)
        return f"{sign}{tenths // 10:03d}.{tenths % 10:01d}"

    def _format_data_line(self, data: Dict, current_time: datetime,
                         foot: Dict) -> Optional[str]:
        """데이터를 출력 형식으로 변환"""

        # 시간
        time_str = current_time.strftime("%y%m%d%H%M%S00")

        # 속도 (3자리)
        speed = f"{data['carSpeed']:03d}"

        # RPM (4자리)
        rpm = f"{data['carRpm']:04d}"

        # IGN 상태 (1자리)
        ign = "1" if (data['extInput'] & 1) else "0"

        # GPS 좌표
        # X, Y 좌표 (각 9자리)
        # ⚠ [미검증/틀림 유력] 아래는 기존 재구현(LE 3바이트 × 0.6).
        #   그러나 exe 디스어셈블(0x4041c5~0x4042bf)은 다른 로직을 보임:
        #   raw를 1,000,000으로 나눠 [도(度) 정수부 * 1e6] + round(나머지 / 0.6) 로 재조합
        #   (분(分)→십진도 변환, ddmm.mmmm → decimal). 게다가 기기유형 분기(0x11 플래그) 존재.
        #   정밀 재현은 실제 exe 출력(정답)과 대조 후 확정할 것. 지금은 구조만 기록.
        gps_x = (data['gpsX'][0] | (data['gpsX'][1] << 8) | (data['gpsX'][2] << 16))
        gps_x_adj = int(gps_x * 0.6)
        gps_x_str = f"{gps_x_adj:09d}"

        gps_y = (data['gpsY'][0] | (data['gpsY'][1] << 8) | (data['gpsY'][2] << 16))
        gps_y_adj = int(gps_y * 0.6)
        gps_y_str = f"{gps_y_adj:09d}"

        # 방향 (3자리)
        # ⚠ [미검증] 실제 exe는 방위각에도 변환/스케일이 있을 수 있음(정답 대조 필요).
        direction = f"{data['direction']:03d}"

        # 가속도 X, Y (각 6자리: ±000.0 형식)
        # [복원·고확신] DTR2Txt.exe 디스어셈블(0x40432f~0x4044f4)에서 확정:
        #   raw 바이트를 signed로 해석(부호), 크기 m에 0.072*9.8*10 을 곱해 truncate → tenths.
        #   whole=tenths//10, frac=tenths%10, 포맷 "+%03d.%01d"/"-%03d.%01d".
        #   상수 출처(.rdata): 0x5c4ab8=0.072, 0x5c4ad8=9.8, 0x5c4ae0=10.0.
        #   기존 재구현은 항상 "+000.0" 하드코딩 → 실제 가속도 폐기 버그였음.
        # ⚠ X/Y 축 대응·출력 열 순서는 정답(실제 exe 출력)으로 최종 확인 필요.
        accel_x = self._format_accel(data['accelerationX'])
        accel_y = self._format_accel(data['accelerationY'])

        # 브레이크 (2자리)
        brake = "11" if (data['devStat'] & 2) else "00"

        # 거리 계산
        # 누적거리 (7자리)
        self.move_distance += data['carSpeed'] / 3600.0 * 1000.0
        total_dist = int(self.base_total_distance + self.move_distance / 1000.0 + 0.5)
        total_dist = min(total_dist, foot['TotalDist'])
        total_dist_str = f"{total_dist:07d}"

        # 일일거리 (4자리)
        daily_dist_raw = self.base_daily_distance + self.move_distance / 1000.0 + 0.5001
        daily_dist = int(daily_dist_raw)
        daily_dist = min(daily_dist, int(total_dist - self.base_total_distance))
        daily_dist_str = f"{daily_dist:04d}"

        # 출력 형식: 일일거리(4) + 누적거리(7) + 시간(14) + 속도(3) + RPM(4) + IGN(1) +
        #            GPS_Y(9) + GPS_X(9) + 방향(3) + 가속도Y(6) + 가속도X(6) + 브레이크(2)
        line = (f"{daily_dist_str}{total_dist_str}{time_str}{speed}{rpm}{ign}"
                f"{gps_y_str}{gps_x_str}{direction}{accel_y}{accel_x}{brake}")

        return line


def main():
    """메인 함수"""
    print("=" * 60)
    print("DTR2Txt - DTR 파일 변환 도구 (Python 버전)")
    print("=" * 60)

    if len(sys.argv) < 2:
        print("\n사용법: python dtr2txt.py <DTR파일경로> [출력디렉토리]")
        print("\n예제:")
        print("  python dtr2txt.py sample.DTR")
        print("  python dtr2txt.py sample.DTR ./output")
        return 1

    dtr_file = sys.argv[1]
    output_dir = sys.argv[2] if len(sys.argv) > 2 else None

    converter = DTR2TxtConverter(dtr_file, output_dir)
    success = converter.process_file()

    return 0 if success else 1


if __name__ == "__main__":
    sys.exit(main())
