---
title: "Chapter 11. Architecture Review"
permalink: /aws-backend/part-16/11-architecture-review/
date: 2026-08-05T09:25:00+09:00
categories:
  - aws
tags:
  - aws
  - backend
  - study
last_modified_at: 2026-08-05T09:00:00+09:00
---

# Chapter 11. Architecture Review
## Well-Architected 관점의 출시 전 설계 검증

> **학습 목표**
>
> - Well-Architected 여섯 Pillar로 누락을 점검한다.
> - Threat Model과 Failure Mode를 실제 흐름에 적용한다.
> - 비용 추정과 운영 준비 상태를 검토한다.
> - 중요 결정과 반대 대안을 ADR로 남긴다.

---

# 요구사항과 실패 시나리오

Operational Excellence는 Runbook과 배포와 관측과 반복 개선 가능성을 검토한다.

Security는 인증과 권한과 암호화뿐 아니라 자산과 신뢰 경계와 공격 경로를 검토한다.

Reliability는 의존성 실패와 가용 영역 손실과 복구 목표를 시험한다.

Performance Efficiency는 요청 패턴과 병목에 맞는 자원과 측정 방법을 확인한다.

Cost Optimization은 고정 비용과 요청당 비용과 유휴 자원을 분리해 추정한다.

피크 시간에 하위 시스템 하나가 느려졌을 때 전체 주문 경로가 함께 멈추는 구조인지 먼저 질문한다.

네트워크 재시도와 중복 메시지와 AZ 장애를 정상적인 운영 조건으로 간주하고 설계를 검증한다.

---

# 설계 원칙

요구사항을 측정 가능한 지표로 바꾸고 제약과 가정을 명시한다.

동기 경로는 사용자 응답에 꼭 필요한 작업으로 줄이고 나머지는 비동기로 분리한다.

상태는 명시적인 원본 저장소에 두고 캐시와 실행 노드는 교체 가능하게 만든다.

실패를 숨기기보다 Timeout과 격리와 재처리와 관측 지점을 설계한다.

가장 복잡한 기술보다 현재 규모에서 운영할 수 있고 진화 가능한 결정을 선택한다.

---

# 아키텍처

```mermaid
flowchart TD
    N0["Requirements"]
    N1["Architecture + data flows"]
    N0 --> N1
    N2["Well-Architected six pillars"]
    N1 --> N2
    N3["Threat model"]
    N2 --> N3
    N4["Failure mode review"]
    N2 --> N4
    N5["Cost estimate"]
    N2 --> N5
    N6["Operational readiness"]
    N2 --> N6
    N7["ADR"]
    N2 -->|"evidence and owners"|N7
    N8["decision"]
    N7 --> N8
    N9["metric"]
    N8 --> N9
    N10["review date"]
    N9 --> N10
```

---

# 선택지 비교

| 기준 | 선택 A | 선택 B | 결정 기준 |
|---|---|---|---|
| 검토 | 핵심 질문 | 증거 | 통과 기준 |
| 보안 | 누가 무엇에 접근하는가 | IAM/Threat Model | 최소 권한 테스트 |
| 신뢰성 | 무엇이 실패하는가 | Game Day 결과 | RTO/RPO 충족 |
| 비용 | 무엇이 비용을 지배하는가 | 견적/실측 | 예산 알람 |
| 운영 | 누가 복구하는가 | Runbook | 담당자 훈련 |

비교표의 결정은 영구 결론이 아니라 현재 요구와 팀의 운영 역량에 기반한 선택이다.

---

# 동작 흐름과 결정

1. Operational Excellence는 Runbook과 배포와 관측과 반복 개선 가능성을 검토한다.

2. Security는 인증과 권한과 암호화뿐 아니라 자산과 신뢰 경계와 공격 경로를 검토한다.

3. Reliability는 의존성 실패와 가용 영역 손실과 복구 목표를 시험한다.

4. Performance Efficiency는 요청 패턴과 병목에 맞는 자원과 측정 방법을 확인한다.

5. Cost Optimization은 고정 비용과 요청당 비용과 유휴 자원을 분리해 추정한다.

6. Sustainability는 과도한 프로비저닝과 불필요한 데이터 보존을 줄이는지 확인한다.

7. Threat Model은 사용자, 관리자, CI, AWS 서비스 사이의 신뢰 경계와 STRIDE 위협을 기록한다.

8. Failure Mode Review는 ALB, ECS, Redis, Aurora, Queue와 외부 결제 각각의 실패 영향과 탐지와 완화를 적는다.

9. 비용 추정의 트래픽과 저장량과 전송량은 예시 가정으로 표시하고 Cost Explorer 실측으로 교정한다.

10. ADR은 상황과 대안과 결정과 결과와 재검토 조건을 짧게 남겨 미래 변경의 근거를 제공한다.

결정 기록에는 선택하지 않은 대안과 다시 검토할 조건도 함께 남긴다.

---

# 구현 예

```text
ADR-016: 주문 이벤트 전달 방식
상황: DB 커밋과 이벤트 발행 사이 유실을 막아야 한다.
대안: 직접 발행, Transactional Outbox, 분산 트랜잭션.
결정: Aurora Outbox와 CDC를 사용한다.
결과: 전달 지연과 중복을 허용하고 소비자를 멱등하게 만든다.
재검토: 이벤트 처리량이나 운영 비용이 합의한 임계값을 넘을 때 수행한다.
```

예제 설정과 수치는 동작 원리를 보여 주기 위한 가정이며 운영값은 측정과 부하 테스트로 확정한다.

---

# 실무 Trade-off

가용성을 높이는 복제와 대기 자원은 비용을 늘리므로 업무 중요도별로 등급을 나눈다.

강한 정합성은 안전한 결정을 돕지만 지연과 결합도를 높일 수 있어 필요한 경계에만 적용한다.

관리형 서비스는 운영 부담을 줄이지만 서비스 한도와 종속성과 비용 모델을 이해해야 한다.

비동기화는 장애 격리와 흡수력을 높이지만 상태 추적과 중복 처리와 재처리 운영이 필요하다.

초기 설계는 단순하게 시작하되 지표와 인터페이스를 남겨 병목이 확인되면 교체할 수 있게 한다.

---

# 장애, 보안과 비용

장애 시나리오는 증상, 탐지 지표, 자동 완화, 수동 Runbook과 복구 확인 순서로 작성한다.

IAM Role에는 필요한 Action과 Resource만 허용하고 장기 Access Key를 애플리케이션에 저장하지 않는다.

전송 구간 TLS와 저장 데이터 KMS 암호화를 적용하고 개인정보 접근은 감사 가능하게 남긴다.

재시도는 지수 Backoff와 Jitter와 횟수 제한을 사용하여 장애 중 부하 증폭을 막는다.

비용은 컴퓨팅 시간, 저장량, 요청 수, 데이터 전송과 고정 네트워크 비용으로 나눠 추적한다.

특정 달러 가격은 Region과 시점과 약정에 따라 달라지므로 확정값 대신 AWS Pricing Calculator와 실제 청구로 검증한다.

---

# 검증 질문

- 이 결정이 해결하려는 구체적인 요구사항과 제약은 무엇인가.
- 한 AZ 또는 외부 의존성이 실패하면 사용자가 어떤 응답을 받는가.
- 중복 요청과 지연된 이벤트와 부분 성공을 어떻게 식별하고 복구하는가.
- 가장 먼저 포화되는 자원과 이를 알려 주는 선행 지표는 무엇인가.
- 보안 경계와 데이터 소유자와 최소 권한의 증거는 무엇인가.
- 예상 비용의 가장 큰 항목과 트래픽 증가에 따른 기울기는 무엇인가.
- 설계 가정을 어떤 부하 테스트와 장애 훈련으로 반증할 수 있는가.

---

# 기억해야 할 내용

- Well-Architected 여섯 Pillar로 누락을 점검한다.
- Threat Model과 Failure Mode를 실제 흐름에 적용한다.
- 비용 추정과 운영 준비 상태를 검토한다.
- 중요 결정과 반대 대안을 ADR로 남긴다.
- 요구사항에서 제약과 대안을 거쳐 결정을 내리고 지표와 훈련으로 검증한다.
- 실패와 비용과 운영 책임이 없는 아키텍처 다이어그램은 완성된 설계가 아니다.

---

# 다음 Chapter

다음 Chapter에서는 [Part 16 Summary](/aws-backend/part-16/12-summary/)로 전체 결정을 연결한다.

앞 장의 결정을 다음 장의 더 구체적인 경계와 운영 절차로 연결한다.
