# 소프트웨어랩 기말 텀프로젝트 · leesunwon

16비트 모노 PCM WAV에서 긴 정적을 찾아 가운데를 줄입니다. 원본 파형에서 삭제 구간을 확인하고, 두 버전을 비교 재생한 뒤 편집 WAV와 구간 CSV를 저장할 수 있습니다. 음성 파일 처리는 브라우저 안에서 이루어집니다.

- [GitHub 저장소](https://github.com/lsw-ll/softwarelab-termproject-leesunwon)
- [브라우저 편집기](https://lsw-ll.github.io/softwarelab-termproject-leesunwon/editor.html)
- [실험 요약 JSON](summary.json) · [개별 시행 CSV](metrics.csv)

## 실행

Windows 11, JavaScript(브라우저 및 Node.js 24.22.3), Python 3을 사용했습니다. 앱과 수치 실험의 추가 패키지 설치는 필요 없습니다. PNG를 다시 그릴 때만 Pillow가 필요합니다.

1. 저장소를 내려받고 `src/index.html`을 최신 Chrome 또는 Edge에서 엽니다.
2. `data/synthetic_clean.wav`를 선택하고 기본 검출 방식에서 **정적 줄이기**를 누릅니다.
3. 6.8초 → 5.2초, 두 삭제 구간을 확인한 뒤 WAV 또는 CSV를 저장합니다.
4. `data/synthetic_noise_0020.wav`를 두 방식으로 처리해 결과를 비교합니다.

PowerShell에서는 프로젝트 폴더에서 다음 명령을 실행합니다.

```powershell
Start-Process .\src\index.html
node src/experiment.cjs
python -m pip install Pillow
python src/plot_results.py
```

## 설계와 검증

1-2강의 WAV 구조를 사용해 RIFF의 PCM 샘플을 읽고 새 WAV를 씁니다. 3강의 적분을 합으로 근사하는 계산을 적용해 20ms 프레임별 RMS를 구합니다. 검출된 0.8초 이상의 정적은 양쪽에 합계 0.3초를 남깁니다.

고정 방식의 임계값은 0.012입니다. 적응 방식은 첫 0.25초의 RMS를 두 배로 하고 최솟값 0.004를 적용합니다. 첫 부분에 목소리가 있으면 잡음이 크다고 추정할 수 있습니다. 두 방식 모두 배경 소리와 작은 발성을 구별할 수 있는 독립적인 음성 인식 기능은 없습니다. 앱은 고정 방식을 기본값으로 사용합니다.

5강의 가우시안 난수와 시드를 적용해 16kHz 합성 데이터에 표준편차 `0, 0.004, 0.010, 0.020, 0.040, 0.070`의 잡음을 각각 10개 시드(2026–2035)로 더합니다. 정답은 [구간 라벨 CSV](ground_truth.csv)에 있습니다. 합성 유효음은 실제 발화를 대신하는 테스트 신호입니다.

| 조건 | 방식 | 편집 후 | 제거 목표 미달 | 유효음 삭제 |
| --- | --- | ---: | ---: | ---: |
| 무잡음 | 고정·적응 | 5.2초 | 0% | 0% |
| σ=0.020 | 고정 | 6.8초 | 100% | 0% |
| σ=0.020 | 적응 | 3.9초 | 0% | 23.684% |
| σ=0.070 | 적응 | 평균 0.666초 | [전체 결과](summary.json) | 평균 89.079% |

무잡음에서 두 정적의 구간별 길이 오차는 각각 0ms이고 유효음 삭제도 0초여서 50ms 이내 및 유효음 삭제 0초 기준을 만족했습니다. 잡음이 커지면 고정 방식이 정적을 건너뛰고, 적응 방식은 작은 유효음까지 정적으로 판단할 수 있습니다. 제거 목표 미달과 유효음 삭제를 함께 봐야 합니다.

- [원본 파형과 삭제 구간](01_waveform_cuts.png)
- [잡음과 두 방식의 오류](02_noise_errors.png)
- [편집 전후 길이](03_edited_duration.png)

## 개발 순서와 제출 자료

입출력 → RMS 검출·편집 → 합성 데이터와 실험 → 브라우저 UI와 시각화 → 발표자료·영상 기획 순으로 진행했습니다. 저장소에는 학번을 제외한 공개용 자료를 올리고, 교수님 제출본에는 지정 파일명과 양식을 적용합니다.

## AI 활용 및 출처

OpenAI Codex를 주제 기획, 계획서 및 구현 초안, 테스트 데이터·그래프 생성, 문서와 발표자료 제작에 사용했습니다. 자동 생성된 산출물은 WAV 입출력과 잘못된 형식 처리, 원본/편집 길이, 합성 데이터 정답과 삭제 구간의 교집합, 브라우저 기능 및 PDF 렌더링을 확인해 검증했습니다.

참고자료는 소프트웨어랩 1-2강 Wave file(3–6쪽), 3강 Integration and differentiation(7–8·25쪽), 5강 Random processing(17–18·22쪽), 12강 Git, 기말 Term Project 안내자료 통합본입니다. 실험용 WAV는 저장소의 스크립트로 직접 생성합니다.


## 전체 개발 폴더

구조를 유지한 [공개용 프로젝트 ZIP](softwarelab-termproject-leesunwon.zip)을 내려받은 뒤 위 실행 절차를 따르세요.

