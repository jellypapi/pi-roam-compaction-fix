# Compaction fix (압축 보완)

[Pi Roam](https://pi.dev/roam)에서 대화를 압축할 때 아래 오류로 실패하지 않게 하는 플러그인입니다.

```
Compaction failed: Summarization hit the token limit; the summary is incomplete
```

[English](README.md)

## 문제

Pi Roam은 압축 요약의 출력을 13,107토큰으로 제한하는데, 생각하는 데 쓴 토큰도 여기에 들어갑니다. 생각 수준이 높으면 요약을 다 쓰기 전에 한도가 찹니다. 그러면 압축이 실패하고, 자동 압축을 기다리던 메시지도 함께 실패합니다. 그 뒤에 보낸 메시지도 같은 이유로 실패합니다.

pi CLI에도 같은 버그가 있었고 [이미 고쳐졌습니다](https://github.com/earendil-works/pi/pull/11036). Pi Roam 쪽은 [earendil-works/pi#13546](https://github.com/earendil-works/pi/issues/13546)에 제보했습니다.

## 바꾸는 것

- 요약할 때만 생각 수준을 `medium` 이하로 낮춥니다. 대화의 생각 수준은 그대로입니다.
- 요약의 출력 한도를 13,107토큰 대신 모델 최대치로 늘립니다.

대화에서 쓰던 모델과 Pi Roam의 요약 지시문을 그대로 씁니다. 요약을 받지 못하면 Pi Roam의 원래 압축이 이어서 합니다. 따로 설정할 것은 없습니다.

## 설치

Pi Roam의 **Plugins** 화면에서 **Add plugin**을 누르고 아래 주소를 붙여 넣습니다.

```
git:github.com/jellypapi/pi-roam-compaction-fix
```

터미널에서는 이렇게 설치합니다.

```sh
pi-roam plugin install git:github.com/jellypapi/pi-roam-compaction-fix
```

Pi Roam 1.10.0과 1.11.0에서 시험했습니다.

압축 요약을 직접 쓰는 다른 플러그인이 함께 켜져 있으면 둘 중 하나만 쓰입니다.

## 언제 지우나

Pi Roam이 이 문제를 고치면 지우면 됩니다. 고쳐지면 첫 번째 테스트("without the plugin …")가 실패합니다.

## 라이선스

MIT입니다. `prompt.ts`의 요약 지시문과 대화 형식은 같은 MIT 라이선스인 [Pi](https://github.com/earendil-works/pi)에서 가져왔습니다.
