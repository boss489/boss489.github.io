---
title: "MySQL 성능 최적화 04. 주문 조회로 이해하는 복합 인덱스"
permalink: /mysql-performance/04-composite-index/
date: 2026-12-29T09:03:00+09:00
categories: [mysql]
tags: [mysql, performance, index]
description: "최근 배송 완료 주문을 조회하는 SQL로 단일 인덱스와 복합 인덱스의 차이, 조기 종료의 조건을 살펴본다."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

최근 한 달의 배송 완료 주문을 최신순으로 1,000건 조회한다. `orders`에 PK와 `member_id` 인덱스만 있다면 날짜와 상태 조건에 맞는 접근 경로가 없다.

```sql
SELECT order_id, member_id, total_price, ordered_at, order_status
FROM orders
WHERE ordered_at >= '2026-03-01'
  AND ordered_at < '2026-04-01'
  AND order_status = 'DELIVERED'
ORDER BY ordered_at DESC
LIMIT 1000;
```

날짜는 시작을 포함하고 다음 달 시작을 제외하는 범위로 지정했다. 이 방식은 시각의 정밀도에 맞춰 말일의 마지막 시간을 계산할 필요가 없다.

## 풀 스캔에서 무엇을 확인할까

원자료의 초기 실행 계획은 `type=ALL`, `key=NULL`이고 `Using where; Using filesort`가 표시된다. 실제 실행에서는 주문 500만 행을 읽고, 조건을 통과한 265,078행 중 최신 1,000행을 골랐다.

필요한 결과보다 훨씬 많은 행을 읽는 것이 문제다. 이 쿼리에는 날짜 범위를 찾아가고 결과를 날짜 역순으로 읽을 수 있는 접근 경로가 필요하다.

## 날짜 인덱스로 얻는 효과

```sql
CREATE INDEX idx_orders_ordered_at
    ON orders (ordered_at);
```

이 인덱스가 선택되면 해당 날짜 범위를 역방향으로 읽을 수 있다. 별도 정렬 없이 최근 주문부터 확인하고, 배송 완료 주문을 1,000건 찾으면 멈춘다.

다만 `order_status`는 인덱스에 없다. 날짜 범위의 후보를 찾은 뒤 실제 행에서 상태를 확인해야 한다. 자료에서는 2,011행을 읽어 1,000행을 반환했다.

이 수치는 데이터 분포에 의존한다. 최근 주문에 배송 완료가 많으면 빨리 끝나지만, 찾는 상태가 드물면 같은 결과를 얻기 위해 훨씬 많은 후보를 확인해야 한다. 결과가 1,000건보다 적으면 범위 끝까지 읽을 수 있다.

## 상태와 날짜를 묶기

```sql
CREATE INDEX idx_orders_status_ordered_at
    ON orders (order_status, ordered_at);
```

이번에는 `DELIVERED` 구간 안에서 날짜 범위를 찾는다. 상태가 고정된 구간은 날짜순으로 정렬돼 있으므로 역방향 스캔과 `LIMIT`을 함께 활용할 수 있다.

두 인덱스의 차이는 다음과 같다.

| 구성 | 탐색하는 범위 | 상태 확인 |
|---|---|---|
| `(ordered_at)` | 날짜가 맞는 모든 상태의 주문 | 실제 행을 읽고 검사 |
| `(order_status, ordered_at)` | 상태와 날짜가 모두 맞는 주문 | 인덱스에서 처리 |

여기서 테이블 접근이 전부 사라지는 것은 아니다. 이 쿼리는 인덱스에 없는 `member_id`, `total_price`도 반환하므로 선택된 행의 본문은 읽어야 한다. 줄어드는 것은 상태가 맞지 않아 버릴 행의 불필요한 접근이다. 커버링 여부는 SELECT 목록까지 확인해야 한다. InnoDB 세컨더리 인덱스의 구성은 [클러스터드 인덱스와 세컨더리 인덱스 문서](https://dev.mysql.com/doc/refman/8.4/en/innodb-index-types.html)에 설명돼 있다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">배송 완료 주문을 찾는 두 경로</strong>
  <div class="mysql-compare">
    <div class="mysql-panel">
      <strong>날짜 단일 인덱스</strong>
      <div class="mysql-node"><code>(ordered_at)</code><span>날짜 범위 안에 여러 상태가 섞임</span></div>
      <span class="mysql-arrow" aria-hidden="true">↓</span>
      <div class="mysql-node"><strong>후보의 본문 읽기</strong><span>상태를 확인하고 맞지 않으면 버림</span></div>
      <span class="mysql-arrow" aria-hidden="true">↓</span>
      <div class="mysql-node mysql-leaf"><strong>1,000건을 찾으면 종료</strong></div>
    </div>
    <div class="mysql-panel">
      <strong>상태·날짜 복합 인덱스</strong>
      <div class="mysql-node"><code>(order_status, ordered_at)</code><span>배송 완료 구간에서 날짜 범위 탐색</span></div>
      <span class="mysql-arrow" aria-hidden="true">↓</span>
      <div class="mysql-node"><strong>선택한 행의 본문 읽기</strong><span>member_id, total_price 가져오기</span></div>
      <span class="mysql-arrow" aria-hidden="true">↓</span>
      <div class="mysql-node mysql-leaf"><strong>1,000건을 찾으면 종료</strong></div>
    </div>
  </div>
  <figcaption>복합 인덱스는 상태가 맞지 않는 행의 조회를 줄인다. 인덱스 밖의 반환 컬럼을 읽는 작업은 남는다.</figcaption>
</figure>

## 자료의 측정 결과를 읽는 방법

| 계획 | 스캔 노드의 실제 반환 행 수 | 최상위 노드의 완료 시간 |
|---|---:|---:|
| 풀 테이블 스캔 | 5,000,000 | 1,193ms |
| 날짜 단일 인덱스 | 2,011 | 18.7ms |
| 상태·날짜 복합 인덱스 | 1,000 | 7.67ms |

위 값은 원자료의 `EXPLAIN ANALYZE` 출력에 나온 관측값이다. 같은 인덱스를 만들면 같은 시간이 나온다는 의미는 아니다. 비교할 점은 전체 테이블을 읽던 계획이 조건에 맞는 범위에서 필요한 수만큼 읽는 계획으로 바뀌었다는 것이다.

복합 인덱스의 추정 `rows`가 여전히 크게 보일 수 있다. 추정 범위에 많은 행이 있어도 실제로는 `LIMIT`을 채우고 멈출 수 있으므로 실제 행 수를 함께 본다.

## 컬럼 순서의 역할

이 예제에서는 동등 조건인 `order_status` 뒤에 범위 조건이면서 정렬 기준인 `ordered_at`을 둔다. 두 컬럼의 역할이 잘 맞는다.

반대로 `(ordered_at, order_status)`는 날짜 구간 안에 여러 상태가 섞인다. 뒤쪽 상태 컬럼을 검사에 쓸 수는 있어도, 같은 방식으로 배송 완료 주문만 연속된 범위로 좁히지는 못한다.

그렇다고 모든 쿼리에 같은 순서를 적용할 수는 없다. 상태 조건 없이 날짜만 조회하는 요청도 많다면 다른 접근 경로가 필요할 수 있다. 인덱스는 한 SQL의 조건뿐 아니라 함께 처리하는 조회와 쓰기 부하를 보고 결정한다.

페이지 단위로 이어서 조회한다면 정렬의 동률도 고려해야 한다. `ordered_at`만 같을 때는 행 순서가 확정되지 않는다. 정확한 페이지 경계가 필요할 때 PK를 정렬 기준에 포함하는 방법은 [페이징 글]({{ '/mysql-performance/11-pagination/' | relative_url }})에서 다룬다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 6장.

[이전: EXPLAIN ANALYZE로 실제 병목 찾기]({{ '/mysql-performance/03-explain-analyze/' | relative_url }}) · [다음: B+Tree와 InnoDB 인덱스 구조]({{ '/mysql-performance/05-index-structure/' | relative_url }})
