---
title: "Chapter 05. Cache Consistency"
permalink: /aws-backend/part-16/05-cache-consistency/
date: 2026-08-05T09:25:00+09:00
categories:
  - aws
tags:
  - aws
  - backend
  - study
last_modified_at: 2026-08-05T09:00:00+09:00
---

# Chapter 05. Cache Consistency
## Redis 성능과 데이터 정합성의 균형

> **학습 목표**
>
> - Cache Aside의 읽기와 무효화 흐름을 설계한다.
> - TTL jitter와 단일 비행으로 Stampede를 줄인다.
> - Hot Key를 탐지하고 분산 전략을 선택한다.
> - Redis 장애 시 핵심 기능을 단계적으로 보호한다.

---

# 요구사항과 실패 시나리오

상품 상세 조회는 Redis를 먼저 확인하고 Miss이면 Aurora를 읽은 뒤 TTL과 함께 저장한다.

상품 변경 트랜잭션이 커밋된 뒤 관련 키를 삭제하여 오래된 캐시 창을 줄인다.

DB 변경과 캐시 삭제는 원자적이지 않으므로 짧은 TTL과 이벤트 재무효화를 함께 사용한다.

모든 키에 같은 TTL을 주지 않고 작은 무작위 jitter를 더해 동시 만료를 분산한다.

인기 상품 Miss에는 분산 Lock보다 요청 합치기와 짧은 대기 후 재조회도 비교한다.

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

## 읽기: Hit와 Miss

아래는 캐시와 DB 호출이 성공하는 읽기 경로다. 같은 키의 Miss는 요청 합치기(single-flight)로 묶고 대표 요청만 DB를 조회한다. 프로세스 내부에서 합치면 다른 서버의 동시 조회까지 막지는 못한다.

```mermaid
sequenceDiagram
    accTitle: Cache Aside 읽기 · Hit와 Miss
    participant Client
    participant App
    participant Redis
    participant DB as Aurora Writer
    Client->>App: 상품 조회
    App->>Redis: GET product:v2:42
    alt Cache Hit
        Redis-->>App: 캐시 값
        App-->>Client: 상품 응답
    else Cache Miss
        Redis-->>App: nil
        Note over App: 같은 키의 요청 합치기<br/>대표 요청이 아래 조회 수행
        App->>DB: SELECT product
        DB-->>App: 상품 값
        App->>Redis: SET product:v2:42 value EX ttl
        Redis-->>App: OK
        Note over App: TTL에 jitter 적용<br/>대기 요청에도 조회 결과 공유
        App-->>Client: 상품 응답
    end
```

캐시 적재에 Reader를 사용하면 복제 지연으로 이전 값이 다시 들어갈 수 있다. 이 예시는 Writer를 조회하지만, 아래의 동시성 문제까지 해결되지는 않는다.

## 쓰기: 커밋 후 캐시 삭제

DB 변경에 실패하면 캐시를 삭제하지 않는다. 변경과 무효화 이벤트를 같은 DB 트랜잭션에 기록하는 Outbox를 두면, 커밋 직후 프로세스가 종료되거나 Redis 삭제가 실패해도 후속 작업을 다시 시도할 근거가 남는다.

```mermaid
sequenceDiagram
    accTitle: 상품 변경 · DB 커밋 후 캐시 무효화
    participant Client
    participant App
    participant DB as Aurora Writer
    participant Redis
    Client->>App: 상품 변경
    App->>DB: BEGIN · UPDATE product<br/>INSERT outbox
    DB-->>App: COMMIT 완료
    App->>Redis: DEL product:v2:42
    alt 삭제 성공
        Redis-->>App: 삭제 결과
    else 삭제 실패 또는 Timeout
        Note over App,Redis: DB 커밋은 유지<br/>Outbox 기반 재처리 필요
    end
    App-->>Client: 변경 성공 · DB 기준
```

Outbox 처리기는 커밋된 이벤트를 읽어 캐시 삭제를 재시도하고, 삭제 성공 뒤 처리 완료를 기록한다. 중복 `DEL`은 허용한다. 메모리 안의 이벤트나 `AFTER_COMMIT` 콜백만으로는 프로세스 종료 뒤 재처리를 보장하지 못한다.

## 남는 경쟁 조건: 삭제 뒤 이전 값이 다시 적재될 수 있다

```mermaid
sequenceDiagram
    accTitle: Cache Aside의 stale refill 경쟁 조건
    participant Read as 읽기 요청 A
    participant Write as 쓰기 요청 B
    participant DB as Aurora Writer
    participant Redis
    Read->>Redis: GET product:v2:42
    Redis-->>Read: Cache Miss
    Read->>DB: SELECT product
    DB-->>Read: 이전 값 v1
    Write->>DB: UPDATE v2 · COMMIT
    DB-->>Write: 커밋 완료
    Write->>Redis: DEL product:v2:42
    Redis-->>Write: 삭제 완료
    Read->>Redis: 뒤늦게 SET v1 EX ttl
    Note over Redis: DB는 v2, 캐시는 v1
```

따라서 **커밋 후 삭제와 TTL만으로 강한 정합성을 보장하지 않는다.** TTL은 적재 시점부터 오래된 값이 남는 시간을 제한하고 jitter는 만료 시각을 분산한다. Outbox 재무효화도 늦은 적재와 다시 경쟁할 수 있다. 엄격한 최신 값이 필요한 가격 확정·재고 차감은 DB의 트랜잭션과 조건부 갱신으로 판단하고, 캐시에 의존해야 한다면 별도의 버전 검증·동시성 프로토콜을 설계한다.

## 장애: DB 우회에도 상한을 둔다

```mermaid
flowchart TD
    accTitle: Redis 장애 시 제한된 DB 우회
    Read["Redis 조회 실패 또는 Circuit Open"] --> Budget{"DB 우회 예산 여유?"}
    Budget -->|"아니오"|Reject["503 등 부하 차단 응답"]
    Budget -->|"예"|DB["제한 시간 안에 DB 조회"]
    DB --> Result{"조회 성공?"}
    Result -->|"아니오"|Reject
    Result -->|"예"|Response["조회 결과 응답"]
    Set["DB 조회 성공 후 Redis 적재만 실패"] --> Response
```

Circuit Breaker는 Redis 호출을 차단하고, 별도의 동시성 제한과 요청 예산이 DB 우회량을 제한한다. 캐시 적재 실패는 관측하고 조회 결과를 반환할 수 있지만, DB 조회 실패를 정상 응답으로 숨기지는 않는다. 요청 합치기의 대기 시간에도 상한을 둔다.

---

# 선택지 비교

| 전략 | 장점 | 위험 | 적용 |
|---|---|---|---|
| Cache Aside | 단순하고 지연 로딩 | Miss 폭주 | 상품 조회 |
| Write Through | 캐시 즉시 갱신 | 쓰기 결합 | 강한 필요 시 |
| 삭제 | 모델 단순 | 짧은 stale | 기본 선택 |
| 갱신 | Hit 유지 | 순서 역전 | 버전 검증 |

비교표의 결정은 영구 결론이 아니라 현재 요구와 팀의 운영 역량에 기반한 선택이다.

---

# 동작 흐름과 결정

1. 상품 상세 조회는 Redis를 먼저 확인하고 Miss이면 Aurora를 읽은 뒤 TTL과 함께 저장한다.

2. 상품 변경 트랜잭션이 커밋된 뒤 관련 키를 삭제하여 오래된 캐시 창을 줄인다.

3. DB 변경과 캐시 삭제는 원자적이지 않으므로 짧은 TTL과 이벤트 재무효화를 함께 사용한다.

4. 모든 키에 같은 TTL을 주지 않고 작은 무작위 jitter를 더해 동시 만료를 분산한다.

5. 인기 상품 Miss에는 분산 Lock보다 요청 합치기와 짧은 대기 후 재조회도 비교한다.

6. Lock 소유권 토큰 없이 삭제하면 다른 요청의 Lock을 해제할 수 있다.

7. Hot Key는 높은 요청률과 큰 값으로 단일 Redis Node를 압박하므로 로컬 캐시나 키 분할을 검토한다.

8. Redis Timeout은 짧게 두고 Circuit Breaker로 실패 호출을 차단한다. DB 우회량은 별도의 동시성 제한과 요청 예산으로 제한한다.

9. 캐시 장애 중 상품 조회는 제한적으로 DB로 우회하지만 재고 차감은 캐시에 의존하지 않는다.

10. Redis 복구 직후 빈 캐시가 DB를 공격하지 않도록 점진적 Warm-up과 Backpressure를 적용한다.

결정 기록에는 선택하지 않은 대안과 다시 검토할 조건도 함께 남긴다.

---

# 구현 예

아래 코드는 정상적인 Cache Aside 조회만 보여 주는 최소 예제다. 요청 합치기, 캐시 예외 처리, DB 우회 제한, 쓰기 트랜잭션과 Outbox 처리는 포함하지 않는다.

```java
public ProductView findProduct(long productId) {
    String key = "product:v2:" + productId;
    return cache.get(key, ProductView.class)
            .orElseGet(() -> {
                ProductView value = repository.findView(productId);
                cache.put(key, value, ttlWithJitter());
                return value;
            });
}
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

- Cache Aside의 읽기와 무효화 흐름을 설계한다.
- TTL jitter와 단일 비행으로 Stampede를 줄인다.
- Hot Key를 탐지하고 분산 전략을 선택한다.
- Redis 장애 시 핵심 기능을 단계적으로 보호한다.
- 요구사항에서 제약과 대안을 거쳐 결정을 내리고 지표와 훈련으로 검증한다.
- 실패와 비용과 운영 책임이 없는 아키텍처 다이어그램은 완성된 설계가 아니다.

---

# 다음 Chapter

다음 Chapter에서는 [Event-Driven Architecture](/aws-backend/part-16/06-event-driven-architecture/)를 학습한다.

앞 장의 결정을 다음 장의 더 구체적인 경계와 운영 절차로 연결한다.
