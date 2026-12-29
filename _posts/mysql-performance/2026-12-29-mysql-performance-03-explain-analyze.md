---
title: "MySQL 성능 최적화 03. EXPLAIN ANALYZE로 실제 병목 찾기"
permalink: /mysql-performance/03-explain-analyze/
date: 2026-12-29T09:02:00+09:00
categories: [mysql]
tags: [mysql, performance, explain]
description: "EXPLAIN ANALYZE의 actual time, rows, loops를 읽고 Top-N 정렬과 조기 종료를 구분한다."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

실행 계획에서 적은 행을 읽을 것으로 예상했는데 실제로는 많은 행을 읽을 수 있다. `EXPLAIN ANALYZE`는 쿼리를 실행해 이 차이를 보여준다. MySQL 8.4에서는 TREE 형식으로 출력한다.

```sql
EXPLAIN ANALYZE
SELECT order_id, member_id, total_price, ordered_at, order_status
FROM orders
WHERE ordered_at >= '2026-03-01'
  AND ordered_at < '2026-04-01'
  AND order_status = 'DELIVERED'
ORDER BY ordered_at DESC
LIMIT 1000;
```

이 명령은 실제 작업을 수행한다. 큰 조회는 그만큼의 부하가 발생하며, 지원되는 변경 문장에 사용하면 데이터도 변경한다. 먼저 일반 `EXPLAIN`으로 범위를 파악하고, 실습 DB에서 조회문을 대상으로 비교하는 편이 좋다.

## actual time, rows, loops

다음은 원자료의 주문 조회 예제에서 가져온 실행 정보다.

```text
actual time=0.512..813 rows=5000000 loops=1
```

| 항목 | 읽는 방법 |
|---|---|
| `0.512` | 첫 행을 반환하기까지 걸린 시간, ms |
| `813` | 이 반복에서 모든 행을 반환하기까지 걸린 시간, ms |
| `rows=5000000` | 이 노드가 반환한 행 수 |
| `loops=1` | 노드를 실행한 횟수 |

반복이 여러 번이면 시간과 행 수를 반복당 평균으로 읽는다. 조인 안쪽 노드가 `rows=10 loops=60000`이라면 전체로는 약 60만 행을 반환한 것이다. 표시값이 반올림되므로 곱한 값이 실제 누적 건수와 정확히 같지는 않을 수 있다.

시간에는 하위 노드 실행이 포함된다. 따라서 노드별 시간을 전부 더하면 같은 작업을 중복 계산한다. 특정 노드의 반복당 시간에 `loops`를 곱한 값은 그 노드의 누적 작업을 가늠하는 데 쓰고, 쿼리 전체 시간은 최상위 노드와 함께 확인한다. 시간의 포함 관계는 [MySQL EXPLAIN 문서](https://dev.mysql.com/doc/refman/8.4/en/explain.html#explain-analyze)에 명시돼 있다.

또한 `actual rows`는 그 노드가 상위로 반환한 행 수다. ICP처럼 노드 내부에서 조건을 검사한다면 버려진 인덱스 엔트리까지 모두 이 숫자에 나타나는 것은 아니다.

## 트리는 데이터가 올라오는 순서로 읽는다

앞의 주문 조회에 적절한 인덱스가 없을 때 원자료의 실행 흐름은 다음과 같다. 시간은 원자료의 관측값이며 여기서 다시 측정한 값은 아니다.

```text
Limit: 1000                       약 1193ms
  Sort: ordered_at DESC           약 1193ms
    Filter: 날짜와 주문 상태      약 1173ms, 265078행 반환
      Table scan on orders        약 813ms, 5000000행 반환
```

먼저 아래쪽 테이블 스캔에서 500만 행이 올라온다. 필터를 통과한 약 26만 행이 정렬의 입력이 되고, 그중 1,000행을 반환한다.

`Using filesort`가 눈에 띄더라도 대부분의 시간은 입력을 읽고 걸러내는 동안 이미 소요됐다. 이 예제에서는 정렬 버퍼 조정보다 읽을 범위를 줄이는 인덱스가 먼저다.

부모와 자식의 시간 차이는 추가 작업의 규모를 살피는 단서다. 실행 단계가 서로 연결돼 있으므로 단순 차감값을 독립적인 정밀 프로파일처럼 다루지는 않는다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">1,000행을 반환하기까지 읽은 양</strong>
  <div><strong>테이블 스캔</strong><span class="mysql-metric">5,000,000행</span></div>
  <div class="mysql-bar" aria-hidden="true"><span style="width: 100%"></span></div>
  <div><strong>날짜·상태 필터 통과</strong><span class="mysql-metric">265,078행</span></div>
  <div class="mysql-bar" aria-hidden="true"><span style="width: 5.30156%"></span></div>
  <div><strong>정렬 후 최종 반환</strong><span class="mysql-metric">1,000행</span></div>
  <div class="mysql-bar" aria-hidden="true"><span style="width: 0.02%"></span></div>
  <figcaption>원자료 6장의 관측값. 막대는 모두 500만 행을 기준으로 한 같은 축이다. 결과가 적어도 앞단의 읽기 작업은 클 수 있다.</figcaption>
</figure>

## Top-N 정렬은 후보 스캔을 없애지 않는다

`ORDER BY ... LIMIT N`에서는 조건이 맞으면 상위 N개 후보를 유지하는 Top-N 최적화를 사용할 수 있다. 전체 결과를 모두 정렬해 보관하는 것보다 메모리와 정렬 작업을 줄일 수 있다.

하지만 인덱스가 원하는 순서를 제공하지 않으면 뒤에 더 좋은 후보가 있는지 확인해야 한다. 상위 20개만 반환하더라도 후보 전체를 읽어야 할 수 있다.

정렬 노드의 `limit input to N row(s) per chunk`와 하위 스캔의 행 수를 같이 읽어야 하는 이유다. 작은 정렬 결과가 곧 작은 입력을 뜻하지 않는다.

## 조기 종료는 입력을 덜 읽는 최적화다

MySQL의 반복자 실행 모델에서는 상위 노드가 하위 노드에서 행을 받아 처리한다. 인덱스 순서가 `ORDER BY`와 맞고 조건에 맞는 행을 충분히 찾았다면, `LIMIT`을 채운 시점에 아래쪽 읽기를 멈출 수 있다.

반면 입력을 모아야 하는 정렬이나 집계 방식이 중간에 있으면 필요한 만큼만 읽고 멈추기 어렵다. 모든 집계가 전체 입력을 먼저 모으는 것은 아니며, 정렬된 입력을 따라 그룹을 처리하는 스트리밍 집계도 있다.

튜닝 전후에는 다음을 비교한다.

- 결과 행 수가 같을 때 하위 노드에서 반환한 행 수가 줄었는가.
- 조인 안쪽 노드의 반복 횟수와 반복당 비용이 줄었는가.
- 첫 행이 나오기까지 기다리는 구간이 어디인가.
- 추정 행 수와 실제 행 수가 크게 어긋나는 단계가 있는가.

추정과 실제가 다르더라도 바로 통계 오류로 결론 내리면 안 된다. `LIMIT`에 의한 조기 종료인지, 반복당 수치와 전체 수치를 비교한 것은 아닌지부터 확인한다. 비교 기준이 같은데도 차이가 크다면 통계와 데이터 편향을 조사한다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 5~6장.

[이전: EXPLAIN으로 실행 계획 읽기]({{ '/mysql-performance/02-explain/' | relative_url }}) · [다음: 주문 조회로 이해하는 복합 인덱스]({{ '/mysql-performance/04-composite-index/' | relative_url }})
