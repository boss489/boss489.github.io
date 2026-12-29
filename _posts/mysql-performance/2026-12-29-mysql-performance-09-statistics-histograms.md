---
title: "MySQL 성능 최적화 09. 옵티마이저의 통계와 히스토그램"
permalink: /mysql-performance/09-statistics-histograms/
date: 2026-12-29T09:08:00+09:00
categories: [mysql]
tags: [mysql, performance, optimizer, histogram]
description: "인덱스가 선택되지 않는 이유를 비용과 통계로 살피고, 편향된 컬럼의 히스토그램을 관리하는 방법."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

인덱스를 만들었는데 풀 스캔을 선택할 때가 있다. 이때는 인덱스가 더 저렴한지부터 확인해야 한다. 많은 행을 읽는 쿼리라면 세컨더리 인덱스와 PK를 오가는 것보다 테이블을 훑는 편이 나을 수 있다.

문제는 비용을 계산하는 입력이 틀렸을 때다. 옵티마이저가 적은 행을 예상해 선택한 경로에서 실제로 많은 행이 나오면 조인과 정렬 비용까지 커질 수 있다.

## 비용은 실행 시간의 단위가 아니다

비용 기반 옵티마이저는 후보 계획의 페이지 접근, 행 평가, 키 비교 등에 필요한 비용을 추정한다. `cost`는 계획을 비교하기 위한 값이며 밀리초가 아니다.

비용 상수는 `mysql.server_cost`, `mysql.engine_cost`에서 관리한다. 하지만 특정 쿼리가 느리다는 이유로 이 값을 먼저 바꾸면 다른 계획에도 영향을 줄 수 있다. 실무에서는 통계와 인덱스 구성을 먼저 확인하는 편이 판단 범위를 좁히기 쉽다.

풀 스캔으로 전환하는 비율도 고정돼 있지 않다. 같은 행 수라도 커버링 여부, 데이터 크기, 캐시 상태에 따라 비용이 달라진다.

## 테이블 통계 확인과 갱신

InnoDB는 행 수와 인덱스의 고유 값 수, 페이지 수 같은 통계를 사용한다. 샘플링으로 수집한 통계이므로 실제 건수와 차이가 있을 수 있다.

```sql
SELECT database_name, table_name, n_rows,
       clustered_index_size, sum_of_other_index_sizes, last_update
FROM mysql.innodb_table_stats
WHERE database_name = 'shop'
  AND table_name = 'orders';
```

조회에는 해당 시스템 테이블을 읽을 권한이 필요하다. `n_rows`는 추정값이며 `COUNT(*)` 결과와 같은 정확한 건수로 취급하지 않는다.

대량 적재 뒤 통계가 실제와 크게 어긋난다면 갱신을 검토한다.

```sql
ANALYZE TABLE orders;
```

그다음 같은 조건값으로 `EXPLAIN`과 `EXPLAIN ANALYZE`를 비교한다. 명령이 성공했다고 성능이 개선됐다고 결론 내리지 않고, 잘못 추정하던 단계의 행 수와 선택한 계획이 어떻게 달라졌는지 확인한다.

## 히스토그램은 값의 분포를 알려준다

실습 데이터에서 주문 상태별 비율은 같지 않다. 이런 편향을 알지 못하면 특정 상태의 행 수를 과소 또는 과대 추정할 수 있다.

히스토그램은 컬럼 값의 분포를 저장한다. 특히 적절한 인덱스 통계로 분포를 알기 어려운 컬럼의 조건 선택도를 추정하는 데 도움이 된다.

```sql
ANALYZE TABLE orders
UPDATE HISTOGRAM ON order_status WITH 10 BUCKETS;
```

고유 값이 지정한 버킷 수 이내이면 값마다 빈도를 담는 싱글톤 히스토그램을 사용할 수 있다. 값이 많으면 구간별로 비슷한 비율의 행을 담는 높이 균등 히스토그램을 사용한다.

싱글톤 버킷에 저장된 빈도는 누적 빈도다. 개별 값의 비율을 읽을 때는 이전 버킷의 누적 빈도를 빼야 한다.

```sql
SELECT COLUMN_NAME, JSON_PRETTY(HISTOGRAM) AS histogram
FROM information_schema.COLUMN_STATISTICS
WHERE SCHEMA_NAME = 'shop'
  AND TABLE_NAME = 'orders'
  AND COLUMN_NAME = 'order_status';
```

히스토그램은 행을 찾아가는 인덱스가 아니다. 데이터 접근 경로를 추가하지 않고, 기존 경로를 선택하는 데 필요한 추정을 돕는다. 컬럼 하나의 분포로 여러 컬럼 사이의 상관관계까지 모두 설명할 수도 없다.

## MySQL 8.4의 자동 갱신 옵션

기본 히스토그램은 수동 갱신이다. MySQL 8.4에서는 다음처럼 자동 갱신을 지정할 수 있다.

```sql
ANALYZE TABLE orders
UPDATE HISTOGRAM ON order_status WITH 10 BUCKETS AUTO UPDATE;
```

자동 갱신으로 지정한 히스토그램은 테이블 통계 재계산과 함께 갱신된다. INSERT나 UPDATE마다 즉시 수정하는 방식은 아니다. 수동 갱신 히스토그램은 필요한 시점에 `UPDATE HISTOGRAM`을 다시 실행한다. [MySQL ANALYZE TABLE 문서](https://dev.mysql.com/doc/refman/8.4/en/analyze-table.html)

설정과 갱신 시각은 다음처럼 확인한다.

```sql
SELECT COLUMN_NAME,
       JSON_EXTRACT(HISTOGRAM, '$."auto-update"') AS auto_update,
       JSON_UNQUOTE(
           JSON_EXTRACT(HISTOGRAM, '$."last-updated"')
       ) AS last_updated
FROM information_schema.COLUMN_STATISTICS
WHERE SCHEMA_NAME = 'shop'
  AND TABLE_NAME = 'orders'
  AND COLUMN_NAME = 'order_status';
```

인덱스처럼 매 행 변경 시 갱신하지 않지만 수집 비용이 없는 것은 아니다. 통계를 만들거나 갱신할 때 데이터 읽기와 자원이 필요하다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">히스토그램은 계획을 고르기 위한 정보다</strong>
  <div class="mysql-compare">
    <div class="mysql-panel">
      <strong>통계가 전달하는 정보</strong>
      <div class="mysql-node"><strong>테이블·인덱스 통계</strong><span>행 수, 키의 고유 값 수, 페이지 수</span></div>
      <span class="mysql-arrow" aria-hidden="true">＋</span>
      <div class="mysql-node mysql-leaf"><strong>히스토그램</strong><span>특정 컬럼 값에 데이터가 몰린 정도</span></div>
    </div>
    <div class="mysql-panel">
      <strong>옵티마이저의 선택</strong>
      <div class="mysql-node"><strong>조건을 통과할 행 수 추정</strong><span>선행 결과와 반복 조회 비용 계산</span></div>
      <span class="mysql-arrow" aria-hidden="true">↓</span>
      <div class="mysql-node mysql-leaf"><strong>접근 경로·조인 순서 선택</strong><span>실행 후 실제 행 수와 비교</span></div>
    </div>
  </div>
  <figcaption>히스토그램을 추가해도 새로운 데이터 탐색 경로가 생기지는 않는다. 기존 경로의 비용 추정을 돕는다.</figcaption>
</figure>

## 조인 순서에 미치는 영향

회원과 주문을 조인할 때 먼저 읽을 테이블의 필터 결과가 중요하다. 적은 행이 남을 것으로 예상한 테이블에서 실제로는 많은 행이 나오면 안쪽 조회의 반복 횟수도 늘어난다.

자료에서는 편향된 컬럼에 히스토그램을 제공한 뒤 조인 순서가 바뀌는 예제를 다룬다. 이를 모든 쿼리에서 히스토그램이 성능을 높인다는 뜻으로 받아들이면 안 된다. 기존 추정이 이미 충분하거나 더 좋은 경로가 없다면 계획이 바뀌지 않을 수 있다.

계획이 의심될 때는 추정과 실제의 차이가 큰 노드를 먼저 찾는다. 그 차이가 오래된 통계 때문인지, 특정 값의 편향인지, 컬럼 간 상관관계인지 좁혀가야 한다. `LIMIT`으로 일찍 멈춘 결과를 전체 범위 추정과 비교한 것은 아닌지도 확인한다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 12장.

[이전: 인덱스 머지, MRR, 인덱스 운영]({{ '/mysql-performance/08-index-features/' | relative_url }}) · [다음: 조인에서 반복되는 테이블 접근 줄이기]({{ '/mysql-performance/10-join-optimization/' | relative_url }})
