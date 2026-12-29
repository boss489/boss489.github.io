---
title: "MySQL 성능 최적화 06. 상품 검색의 정렬과 LIMIT 최적화"
permalink: /mysql-performance/06-order-by-limit/
date: 2026-12-29T09:05:00+09:00
categories: [mysql]
tags: [mysql, performance, index, sorting]
description: "상품 검색 예제로 범위 조건과 정렬 컬럼의 순서가 filesort와 조기 종료에 미치는 영향을 살펴본다."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

조회 조건에 쓰는 컬럼을 모두 인덱스에 넣어도 별도 정렬이 남을 수 있다. 컬럼이 포함됐는지만큼 그 순서가 중요하기 때문이다.

자료의 상품 검색은 카테고리와 상태를 지정하고 가격을 제한한 뒤, 생성일 순서로 20건을 가져온다.

```sql
SELECT *
FROM product
WHERE category_id = 11
  AND product_status = 'ACTIVE'
  AND price BETWEEN 10000 AND 50000
ORDER BY created_at
LIMIT 20;
```

## 가격을 먼저 좁히는 인덱스

```sql
CREATE INDEX idx_product_cate_status_price_created
    ON product (category_id, product_status, price, created_at);
```

`category_id`와 `product_status`가 고정되면 해당 구간은 먼저 가격순으로 정렬돼 있고, 같은 가격 안에서 생성일순으로 정렬돼 있다.

따라서 여러 가격에 걸친 범위를 읽을 때 전체가 생성일순으로 나오지는 않는다. `created_at`을 뒤에 넣었어도 `ORDER BY created_at`을 위해 별도 정렬이 필요하다.

가격 범위로 후보를 크게 줄일 수 있다는 장점은 있다. 하지만 상위 20개를 정하려면 그 범위의 후보를 확인해야 한다. Top-N 정렬이 적용돼도 이 입력 스캔은 남는다.

## 생성일 순서를 먼저 확보하는 인덱스

```sql
CREATE INDEX idx_product_cate_status_created
    ON product (category_id, product_status, created_at);
```

이번에는 카테고리와 상태가 고정된 구간이 생성일순으로 정렬된다. 인덱스를 따라 읽으면서 가격 조건을 확인하고, 20개를 찾으면 멈출 수 있다.

가격은 인덱스에 없으므로 후보의 실제 행에서 검사한다. `SELECT *`를 사용하므로 가격 조건을 통과한 행의 다른 컬럼도 필요하다.

| 인덱스의 뒤쪽 순서 | 먼저 얻는 효과 | 남는 작업 |
|---|---|---|
| `price, created_at` | 가격 범위로 후보 축소 | 후보를 생성일순으로 정렬 |
| `created_at` | 원하는 순서로 읽기 | 후보의 실제 행에서 가격 검사 |

원자료에서는 첫 번째 복합 인덱스의 스캔 노드가 90,975행을 반환했다. 생성일순 인덱스로 바꾼 뒤에는 45행을 읽어 가격 조건에 맞는 20행을 찾았다. 완료 시간도 자료의 출력상 289ms에서 0.250ms로 줄었다. 이 수치는 해당 실습 데이터의 관측값이다.

실행 계획에서 확인할 변화는 `Sort` 노드가 사라지고, 스캔이 적은 행에서 끝나는지다. `EXPLAIN`의 추정 후보 수가 커 보여도 `EXPLAIN ANALYZE`에서는 조기 종료가 나타날 수 있다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">가격 뒤의 생성일은 전체 생성일순이 아니다</strong>
  <div class="mysql-compare">
    <div class="mysql-panel">
      <strong>가격 → 생성일</strong>
      <ul class="mysql-records">
        <li><span>15,000원</span><b>05-20</b></li>
        <li><span>30,000원</span><b>05-15</b></li>
        <li><span>45,000원</span><b>05-22</b></li>
      </ul>
      <p>가격 그룹이 바뀌면 날짜가 앞뒤로 섞인다. 생성일순 결과를 위해 정렬이 필요하다.</p>
    </div>
    <div class="mysql-panel">
      <strong>생성일 순서로 읽기</strong>
      <ul class="mysql-records">
        <li><b>05-15</b><span>30,000원</span></li>
        <li><b>05-20</b><span>15,000원</span></li>
        <li><b>05-22</b><span>45,000원</span></li>
      </ul>
      <p>읽는 순서대로 가격을 검사한다. 조건에 맞는 20개를 찾으면 읽기를 멈출 수 있다.</p>
    </div>
  </div>
  <figcaption>카테고리와 상태가 고정된 구간을 비교했다. 원자료의 예시 값으로 순서를 표현했으며 전체 실습 데이터는 아니다.</figcaption>
</figure>

## 정렬 우선이 항상 유리하지는 않다

가격 조건이 매우 좁거나 조건에 맞는 상품이 생성일순 인덱스의 뒤쪽에 몰려 있으면 어떨까. 20개를 모으려고 많은 후보를 읽을 수 있다. 결과가 20개보다 적으면 카테고리와 상태에 맞는 구간을 끝까지 읽을 수도 있다.

이때는 가격으로 소수의 후보를 찾고 정렬하는 쪽이 더 저렴할 수 있다. 두 계획을 비교할 때는 다음을 확인한다.

- 가격 범위가 전체 후보를 얼마나 줄이는가.
- 읽기 시작하는 쪽에 가격 조건을 만족하는 상품이 얼마나 있는가.
- 반환할 건수와 OFFSET이 얼마나 큰가.
- 실제 행에 접근하는 횟수가 얼마나 되는가.

인덱스로 정렬이 가능해도 옵티마이저는 행 조회 비용 등을 고려해 다른 계획을 고를 수 있다. 관련 조건은 [MySQL의 ORDER BY 최적화 문서](https://dev.mysql.com/doc/refman/8.4/en/order-by-optimization.html)에 정리돼 있다.

## 가격 조건까지 인덱스에서 검사하려면

생성일 뒤에 가격을 추가하는 구성을 검토할 수 있다.

```sql
CREATE INDEX idx_product_cate_status_created_price
    ON product (category_id, product_status, created_at, price);
```

생성일 순서를 유지하면서 가격 조건을 인덱스 엔트리로 검사할 수 있다. ICP가 적용되면 가격이 맞지 않는 후보의 테이블 접근을 줄인다.

가격이 뒤에 있다는 이유로 읽을 구간이 자동으로 줄어드는 것은 아니다. 이 경우의 효과는 스캔 중 후보를 버리는 위치가 테이블 조회 전으로 옮겨가는 데 있다. 다음 글에서 ICP와 커버링의 차이를 살펴본다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 9장과 10장의 ICP 적용 예제.

[이전: B+Tree와 InnoDB 인덱스 구조]({{ '/mysql-performance/05-index-structure/' | relative_url }}) · [다음: ICP, 커버링 인덱스, 스킵 스캔]({{ '/mysql-performance/07-icp-covering-skip-scan/' | relative_url }})
