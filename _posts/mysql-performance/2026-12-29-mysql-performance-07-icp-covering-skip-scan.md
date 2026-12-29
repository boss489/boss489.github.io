---
title: "MySQL 성능 최적화 07. ICP, 커버링 인덱스, 스킵 스캔"
permalink: /mysql-performance/07-icp-covering-skip-scan/
date: 2026-12-29T09:06:00+09:00
categories: [mysql]
tags: [mysql, performance, index, icp]
description: "ICP와 커버링 인덱스가 줄이는 비용을 구분하고, MySQL 8.4 스킵 스캔의 적용 조건을 정리한다."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

세컨더리 인덱스로 후보를 찾은 뒤 테이블을 다시 읽는 비용을 줄이는 방법이 있다. ICP와 커버링 인덱스다. 둘은 `EXPLAIN`에 비슷한 이름으로 나타나지만 줄이는 작업이 다르다.

## ICP는 테이블을 읽기 전에 조건을 검사한다

앞의 상품 검색에서 생성일순을 유지하면서 가격도 검사하려면 다음 인덱스를 검토할 수 있다.

```sql
CREATE INDEX idx_product_cate_status_created_price
    ON product (category_id, product_status, created_at, price);

EXPLAIN
SELECT *
FROM product
WHERE category_id = 11
  AND product_status = 'ACTIVE'
  AND price BETWEEN 10000 AND 50000
ORDER BY created_at
LIMIT 20;
```

카테고리와 상태로 구간을 찾고 생성일순으로 읽는다. 가격 조건은 인덱스 엔트리에 있는 `price`로 검사할 수 있다.

ICP가 적용되면 스토리지 엔진은 가격이 맞지 않는 후보를 인덱스에서 버린다. 조건에 맞는 후보에 대해서만 PK로 행을 찾아 나머지 컬럼을 가져온다. `Extra`의 `Using index condition`이 이 동작을 나타낸다.

InnoDB에서는 ICP를 세컨더리 인덱스에 적용한다. 클러스터드 인덱스는 이미 행을 읽은 상태라 같은 방식으로 테이블 읽기를 줄일 수 없기 때문이다. 서브쿼리나 저장 함수 등을 포함한 조건에는 제약이 있다. [MySQL ICP 문서](https://dev.mysql.com/doc/refman/8.4/en/index-condition-pushdown-optimization.html)

ICP가 인덱스의 탐색 범위까지 좁혀주는 것은 아니다. 이 구성에서는 생성일순 후보를 계속 읽으면서 가격을 검사한다. `EXPLAIN ANALYZE`에서 상위로 반환한 행이 줄었어도 그만큼만 인덱스 엔트리를 읽었다고 단정할 수 없다.

## 커버링은 필요한 값을 인덱스에서 얻는다

같은 인덱스에서 조회 컬럼을 다음처럼 제한한다.

```sql
EXPLAIN
SELECT product_id, category_id, product_status, created_at, price
FROM product
WHERE category_id = 11
  AND product_status = 'ACTIVE'
  AND price BETWEEN 10000 AND 50000
ORDER BY created_at
LIMIT 20;
```

쿼리가 참조하는 컬럼이 인덱스에 모두 있다. `product_id`는 PK이므로 세컨더리 인덱스에 포함된다. 실행 계획에서는 `Using index` 또는 `Covering index lookup`을 확인한다.

ICP는 버릴 후보의 행 조회를 줄인다. 커버링은 결과에 필요한 컬럼을 인덱스에서 얻도록 한다. 커버링 접근에서 `Using where`가 같이 나와도 모순이 아니다. 인덱스에서 받은 값에 추가 조건을 검사할 수 있다.

커버링을 만들려고 큰 문자열과 본문 컬럼까지 모두 인덱스에 넣으면 인덱스가 커진다. 필요한 SELECT 컬럼을 줄일 수 있는지 먼저 확인하고, 추가 컬럼의 크기와 쓰기 비용을 비교해야 한다.

## 스킵 스캔은 선행 값별로 범위를 나눠 읽는다

자료의 별도 실습 테이블 `skip_demo`에는 `(grade, score)` 인덱스가 있다. 이 테이블은 기본 `shop` 테이블과 별도로 준비하는 예제다.

```sql
EXPLAIN
SELECT grade, score
FROM skip_demo
WHERE score BETWEEN 100 AND 110;
```

선행 컬럼인 `grade` 조건이 없으면 일반적인 왼쪽 접두사 탐색으로 점수 구간 하나를 바로 찾기 어렵다. 스킵 스캔은 등급의 각 고유 값으로 이동한 뒤 그 안에서 점수 범위를 읽는다.

등급의 종류가 적으면 여러 번 범위 탐색을 하더라도 전체 인덱스를 읽는 것보다 저렴할 수 있다. 반대로 선행 값의 종류가 매우 많으면 작은 탐색을 반복하는 비용이 커진다.

MySQL 8.4의 주요 적용 조건은 다음과 같다.

- 단일 테이블 조회여야 한다.
- 쿼리가 참조하는 컬럼이 인덱스에 포함돼야 한다.
- `GROUP BY`, `DISTINCT`를 사용하지 않아야 한다.
- 건너뛸 선행 키 뒤에 범위 조건이 있어야 한다.

조건을 만족해도 선택 여부는 비용에 따라 달라진다. 적용됐다면 `Using index for skip scan`을 확인할 수 있다. 세부 제약은 [Range Optimization의 Skip Scan 설명](https://dev.mysql.com/doc/refman/8.4/en/range-optimization.html#range-access-skip-scan)에 있다.

인덱스 밖의 `memo` 같은 컬럼을 SELECT에 추가하면 커버링 조건이 깨져 같은 스킵 스캔을 사용할 수 없다. 조회 컬럼 하나가 실행 계획을 바꾸는 사례다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">각 최적화가 줄이는 지점</strong>
  <ul class="mysql-flow">
    <li><span class="mysql-step">ICP</span><strong>인덱스에서 먼저 거르기</strong><span>후보 탐색 → 조건 검사 → 통과한 행만 본문 조회</span></li>
    <li><span class="mysql-step">커버링</span><strong>필요한 컬럼을 인덱스에서 얻기</strong><span>후보 탐색 → 인덱스의 값으로 결과 구성</span></li>
    <li><span class="mysql-step">스킵 스캔</span><strong>인덱스 구간 건너뛰기</strong><span>선행 값별 이동 → 뒤쪽 키의 범위만 읽기</span></li>
  </ul>
  <figcaption>서로 다른 비용을 줄이는 기능이다. 특히 ICP 노드가 반환한 행 수는 내부에서 검사한 모든 엔트리 수와 다를 수 있다.</figcaption>
</figure>

## 무엇이 줄었는지 구분하기

| 방법 | 주로 줄이는 작업 | 남을 수 있는 작업 |
|---|---|---|
| ICP | 조건에 맞지 않는 후보의 테이블 접근 | 후보 인덱스 스캔, 통과한 행의 테이블 조회 |
| 커버링 | 결과 컬럼을 얻기 위한 테이블 조회 | 인덱스 스캔과 조건 검사 |
| 스킵 스캔 | 조건에 맞지 않는 인덱스 구간 읽기 | 선행 고유 값별 반복 탐색 |

세 기능을 반드시 차례대로 적용해야 하는 것은 아니다. 현재 쿼리에서 비용이 드는 작업이 무엇인지에 따라 선택한다. 선행 컬럼 없이 범위 조회하는 요청이 자주 쓰인다면 스킵 스캔에 기대기보다 조회 조건에 맞는 인덱스를 별도로 검토할 수 있다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 10장.

[이전: 상품 검색의 정렬과 LIMIT 최적화]({{ '/mysql-performance/06-order-by-limit/' | relative_url }}) · [다음: 인덱스 머지, MRR, 인덱스 운영]({{ '/mysql-performance/08-index-features/' | relative_url }})
