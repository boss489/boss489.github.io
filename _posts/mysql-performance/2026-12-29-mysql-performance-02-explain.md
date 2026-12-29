---
title: "MySQL 성능 최적화 02. EXPLAIN으로 실행 계획 읽기"
permalink: /mysql-performance/02-explain/
date: 2026-12-29T09:01:00+09:00
categories: [mysql]
tags: [mysql, performance, explain]
description: "EXPLAIN의 type, key, key_len, rows, filtered, Extra를 연결해 쿼리의 접근 경로를 읽는 방법."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

`EXPLAIN`은 MySQL이 쿼리를 어떻게 실행할지 보여준다. 인덱스 이름을 확인하는 데서 멈추지 않고, 어떤 범위를 읽고 얼마나 걸러낼지까지 읽어야 한다.

## 먼저 볼 순서

자료의 상품 검색 쿼리로 실행 계획을 확인한다. 표 형식을 명시하면 세션의 기본 출력 설정과 관계없이 같은 형태로 읽을 수 있다.

```sql
EXPLAIN FORMAT=TRADITIONAL
SELECT *
FROM product
WHERE category_id = 11
  AND price BETWEEN 10000 AND 50000
  AND product_status = 'ACTIVE'
ORDER BY created_at
LIMIT 20;
```

처음에는 다음 순서로 읽으면 된다.

1. `table`, `id`, `select_type`으로 어떤 테이블과 쿼리 블록인지 확인한다.
2. `type`으로 행에 접근하는 방식을 본다.
3. `possible_keys`, `key`, `key_len`, `ref`로 인덱스 선택과 탐색 조건을 확인한다.
4. `rows`, `filtered`로 조사할 행 수와 남을 비율을 읽는다.
5. `Extra`에서 추가 필터링, 정렬, 임시 테이블 사용을 확인한다.

조인 구조가 복잡하면 `EXPLAIN FORMAT=TREE`를 함께 본다. 비용 정보를 더 확인하려면 `FORMAT=JSON`을 사용할 수 있다. `SHOW WARNINGS`에는 쿼리 재작성 정보 등이 나타날 수 있다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">EXPLAIN을 읽는 순서</strong>
  <ol class="mysql-flow">
    <li><span class="mysql-step">01</span><strong>어디를 읽는가</strong><span><code>table · type</code></span><span>테이블과 접근 방식</span></li>
    <li><span class="mysql-step">02</span><strong>어떤 키를 쓰는가</strong><span><code>key · key_len · ref</code></span><span>인덱스와 탐색 조건</span></li>
    <li><span class="mysql-step">03</span><strong>얼마나 남는가</strong><span><code>rows × filtered / 100</code></span><span>다음 단계의 예상 입력</span></li>
    <li><span class="mysql-step">04</span><strong>추가 작업은 무엇인가</strong><span><code>Extra</code></span><span>필터링·정렬·임시 테이블</span></li>
  </ol>
  <figcaption>추정한 작업을 파악한 뒤 EXPLAIN ANALYZE의 실제 행 수와 반복 횟수로 확인한다.</figcaption>
</figure>

## type은 접근 방식이다

| type | 의미 | 함께 확인할 점 |
|---|---|---|
| `const` | PK나 유니크 키를 상수로 비교해 최대 한 행 조회 | 유일한 키 전체를 조건으로 사용했는가 |
| `eq_ref` | 선행 행마다 유일한 키로 후행 테이블 조회 | 한 번에 최대 한 행이어도 반복 횟수가 많지 않은가 |
| `ref` | 비유니크 키 또는 키의 일부를 동등 조건으로 조회 | 같은 값에 몇 행이 몰려 있는가 |
| `range` | 인덱스의 한 구간 또는 여러 구간 조회 | 범위가 넓어 읽는 행 수가 많지 않은가 |
| `index` | 인덱스 전체 스캔 | 커버링 여부와 전체 인덱스 크기는 어떠한가 |
| `ALL` | 테이블 전체 스캔 | 실제로 전체에 가까운 데이터를 읽어야 하는가 |

이 목록을 성능 순위표처럼 사용하면 안 된다. 작은 코드 테이블을 전부 읽거나 대부분의 행을 집계한다면 `ALL`이 합리적일 수 있다. 반대로 `ref`여도 같은 키에 수십만 행이 몰려 있으면 많은 작업이 필요하다.

## 후보 인덱스와 선택한 인덱스

`possible_keys`는 후보, `key`는 선택한 인덱스다. 후보가 있어도 테이블을 넓게 읽는 편이 더 저렴하다고 추정하면 풀 스캔을 선택할 수 있다.

반대로 검색 조건에 맞는 후보가 없어도, 필요한 컬럼이 모두 포함된 작은 인덱스를 전체 스캔할 수 있다. 이 경우 `possible_keys`가 비어 있고 `key`에는 인덱스 이름이 표시될 수 있다.

`key_len`은 탐색에 사용하는 키의 최대 길이를 바이트 단위로 보여준다. 컬럼 타입, 문자 집합, NULL 허용 여부를 함께 알아야 어떤 컬럼까지 사용했는지 해석할 수 있다.

여기서 주의할 점은 `key_len`만으로 인덱스의 모든 쓰임을 설명할 수 없다는 것이다. 탐색 범위를 좁히는 데 쓰지 않은 뒤쪽 컬럼도 정렬, ICP, 커버링에 쓰일 수 있다.

`ref`는 인덱스와 비교하는 대상을 보여준다. 상수라면 `const`, 조인이라면 다른 테이블의 컬럼이 표시된다. 예상과 다르면 조인 컬럼의 타입이나 비교식도 확인한다.

## rows와 filtered는 추정값이다

`rows`는 해당 접근에서 조사할 것으로 예상한 행 수다. `filtered`는 조건을 통과할 것으로 예상한 비율이다.

```text
다음 단계로 넘길 것으로 예상하는 행 수 ≈ rows × filtered / 100
```

이 계산으로 실제 처리량을 확정할 수는 없다. 조인 안쪽에서는 선행 행마다 접근이 반복될 수 있고, `LIMIT`으로 일찍 멈추면 예상 범위를 끝까지 읽지 않을 수도 있다.

`filtered = 100`도 쿼리가 빠르다는 보증은 아니다. 읽은 행을 모두 사용하더라도 그 행 수가 많으면 느릴 수 있다. 추정과 실제의 차이는 다음 글의 `EXPLAIN ANALYZE`로 확인한다.

## Extra의 표현을 구분하기

| 표시 | 의미 |
|---|---|
| `Using index` | 필요한 컬럼을 인덱스에서 얻을 수 있는 커버링 접근 |
| `Using index condition` | 테이블 행을 읽기 전에 인덱스 조건을 검사하는 ICP |
| `Using where` | 추가 조건 검사로 행을 걸러냄 |
| `Using filesort` | 인덱스 순서로 해결하지 못한 별도 정렬 |
| `Using temporary` | 처리 과정에서 내부 임시 테이블을 사용함을 나타내는 단서 |
| `Backward index scan` | 인덱스를 역방향으로 읽음 |

`Using index`는 단순히 인덱스를 선택했다는 뜻이 아니다. 인덱스 선택 여부는 `key`에서 확인한다. `Using index condition`은 이름이 비슷하지만 행 전체를 읽어야 하는 상황에서 불필요한 접근을 줄이는 기능이다.

`filesort`가 반드시 디스크 정렬이라는 뜻도 아니다. 정렬할 양이 작으면 메모리에서 끝날 수 있다. `Using temporary`나 `Using filesort`가 보인다는 이유만으로 가장 큰 병목이라고 단정하지 말고, TREE 형식과 실제 행 수를 확인해야 한다. 정렬 방식은 [MySQL의 ORDER BY 최적화 문서](https://dev.mysql.com/doc/refman/8.4/en/order-by-optimization.html)에서 확인할 수 있다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 4장.

[이전: 쿼리 실행 흐름과 실습 데이터]({{ '/mysql-performance/01-architecture/' | relative_url }}) · [다음: EXPLAIN ANALYZE로 실제 병목 찾기]({{ '/mysql-performance/03-explain-analyze/' | relative_url }})
