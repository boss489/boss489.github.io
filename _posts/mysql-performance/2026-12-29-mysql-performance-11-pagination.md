---
title: "MySQL 성능 최적화 11. 깊은 OFFSET과 커서 페이징"
permalink: /mysql-performance/11-pagination/
date: 2026-12-29T09:10:00+09:00
categories: [mysql]
tags: [mysql, performance, pagination, sorting]
description: "OFFSET이 커질 때 늘어나는 작업과 지연 조인의 한계를 살피고, 날짜와 PK를 이용한 복합 커서를 구성한다."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

첫 페이지는 빠른데 뒤로 갈수록 느려지는 목록이 있다. `LIMIT 20`으로 결과를 제한해도 `OFFSET`만큼 앞의 행을 읽고 버리는 작업은 남기 때문이다.

## 정렬과 건너뛰기는 각각 비용이 든다

```sql
SELECT order_id, member_id, order_status, total_price, ordered_at
FROM orders
ORDER BY ordered_at DESC, order_id DESC
LIMIT 20 OFFSET 100000;
```

정렬에 맞는 인덱스가 없다면 후보를 읽어 정렬해야 한다. Top-N 최적화를 사용하더라도 OFFSET과 LIMIT을 합친 위치까지 고려해야 하므로 첫 페이지와 같은 양의 후보만 유지할 수는 없다.

`filesort`는 별도 정렬을 뜻하며, 항상 디스크를 사용한다는 뜻은 아니다. 정렬할 데이터가 커져 메모리에 담기 어렵다면 임시 파일을 이용할 수 있다. 버퍼를 키우는 것만으로 조회량 자체가 줄지는 않는다.

정렬 인덱스를 만들어도 OFFSET만큼의 건너뛰기는 남는다.

```sql
CREATE INDEX idx_orders_ordered_at_id
    ON orders (ordered_at DESC, order_id DESC);
```

이 인덱스가 선택되면 정렬 순서로 읽을 수 있다. 하지만 반환할 컬럼에 `total_price` 등이 있어 행 본문 접근도 필요할 수 있다. 깊은 페이지에서는 많은 후보를 읽고 버리는 비용까지 봐야 한다.

## 지연 조인으로 본문 조회를 뒤로 미루기

자료의 지연 조인 방식에 동률을 구분할 PK 정렬을 포함하면 다음과 같이 쓸 수 있다.

```sql
SELECT o.order_id, o.member_id, o.order_status,
       o.total_price, o.ordered_at
FROM orders o
JOIN (
    SELECT order_id, ordered_at
    FROM orders
    ORDER BY ordered_at DESC, order_id DESC
    LIMIT 20 OFFSET 100000
) page ON page.order_id = o.order_id
ORDER BY page.ordered_at DESC, page.order_id DESC;
```

안쪽 쿼리는 인덱스에 있는 컬럼으로 페이지의 PK를 정한다. 그다음 선택한 소수의 PK에 대해서만 본문을 가져온다. 바깥쪽 결과 순서도 명시해야 한다. 서브쿼리가 정렬됐다고 최종 결과 순서가 자동으로 보장되지는 않는다.

이 방식은 버릴 행의 본문 조회를 줄인다. OFFSET까지 인덱스를 읽는 작업 자체는 남는다. 첫 페이지처럼 건너뛸 양이 적다면 추가 조인의 이점이 작을 수 있다.

## 같은 시각의 주문을 구분해야 한다

주문 시각은 여러 행에서 같을 수 있다. `ORDER BY ordered_at DESC`만으로는 같은 시각의 행 사이 순서가 정해지지 않는다. 계획이 달라지거나 LIMIT을 바꾸면 동률 행의 순서도 달라질 수 있다.

PK를 정렬 기준에 포함하면 주어진 데이터에서 순서가 확정된다.

```sql
ORDER BY ordered_at DESC, order_id DESC
```

이 원칙은 OFFSET과 커서 방식 모두에 적용된다. 동률의 처리와 LIMIT의 관계는 [MySQL LIMIT 최적화 문서](https://dev.mysql.com/doc/refman/8.4/en/limit-optimization.html)에 설명돼 있다.

## 마지막 행의 위치로 다음 페이지 찾기

커서 방식은 앞의 행 개수를 세어 버리는 대신 마지막으로 본 정렬 값을 조건에 사용한다.

첫 요청에는 커서가 없다.

```sql
SELECT order_id, member_id, ordered_at
FROM orders
ORDER BY ordered_at DESC, order_id DESC
LIMIT 20;
```

자료의 예제에서 마지막 행은 `ordered_at = '2026-04-01 23:57:59'`, `order_id = 245876`이다. 다음 페이지는 이 두 값을 함께 전달한다.

```sql
SELECT order_id, member_id, ordered_at
FROM orders
WHERE ordered_at < '2026-04-01 23:57:59'
   OR (
       ordered_at = '2026-04-01 23:57:59'
       AND order_id < 245876
   )
ORDER BY ordered_at DESC, order_id DESC
LIMIT 20;
```

시각이 더 이르면 다음 페이지에 속한다. 시각이 같으면 ID가 더 작은 행부터 이어 읽는다. 같은 시각의 행을 건너뛰거나 다시 읽지 않도록 커서에 두 값을 모두 넣어야 한다. 예제의 실제 값은 직전 페이지 마지막 행에서 가져와 바인딩한다.

다른 필터를 추가할 때는 OR로 연결한 커서 조건 전체를 괄호로 감싸고, 모든 페이지에 같은 필터를 적용해야 한다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">같은 시각 안에서는 PK로 경계를 나눈다</strong>
  <div class="mysql-node"><code>ORDER BY ordered_at DESC, order_id DESC</code></div>
  <span class="mysql-arrow" aria-hidden="true">↓</span>
  <ul class="mysql-records">
    <li><span>23:57:59 · ID 880123</span><span>이미 읽은 행</span></li>
    <li class="mysql-cursor"><strong>23:57:59 · ID 245876</strong><strong>마지막 행 · 커서</strong></li>
    <li class="mysql-next"><span>23:57:59 · 더 작은 ID</span><span>다음 페이지</span></li>
    <li class="mysql-next"><span>더 이른 주문 시각</span><span>다음 페이지</span></li>
  </ul>
  <figcaption>원자료의 페이지 경계 예시. 다음 요청은 시각과 ID를 함께 비교한다. 시각 하나만 비교하면 같은 시각의 나머지 행을 놓칠 수 있다.</figcaption>
</figure>

## 커서 방식의 범위와 한계

정렬과 조건을 지원하는 인덱스가 있으면 깊은 OFFSET을 세는 작업을 피할 수 있다. 그러나 추가 필터가 많은 후보를 버리거나 인덱스와 정렬이 맞지 않으면 여전히 많이 읽을 수 있다. 페이지 깊이와 무관하게 언제나 같은 시간이 걸리는 것은 아니다.

커서만으로 임의의 페이지 번호에 바로 이동하기는 어렵다. 다음 페이지를 이어 보는 목록에는 잘 맞지만 페이지 번호 점프가 중요한 화면은 요구사항을 따로 검토해야 한다.

복합 커서는 동률의 경계를 해결한다. 페이지를 넘기는 사이 데이터나 정렬 값이 변경될 때까지 동일한 스냅샷을 보장하는 기능은 아니다. 목록에서 어느 정도의 변경을 허용할지, 고정된 시점의 결과가 필요한지도 구분해야 한다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 15장.

[이전: 조인에서 반복되는 테이블 접근 줄이기]({{ '/mysql-performance/10-join-optimization/' | relative_url }}) · [다음: GROUP BY와 사전 집계 테이블]({{ '/mysql-performance/12-aggregation/' | relative_url }})
