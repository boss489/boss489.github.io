---
title: "MySQL 성능 최적화 08. 인덱스 머지, MRR, 인덱스 운영"
permalink: /mysql-performance/08-index-features/
date: 2026-12-29T09:07:00+09:00
categories: [mysql]
tags: [mysql, performance, index, optimizer]
description: "인덱스 머지와 MRR의 역할, 함수·숨김·내림차순 인덱스, 힌트와 인덱스 유지 비용을 정리한다."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

복합 인덱스 하나로 모든 조회를 해결할 수는 없다. 서로 다른 컬럼의 OR 조건을 처리하거나, 많은 행을 다시 읽거나, 인덱스 삭제 영향을 확인할 때는 다른 기능이 필요하다.

## 인덱스 머지는 같은 테이블의 여러 탐색 결과를 합친다

MySQL은 한 테이블에 대해 여러 인덱스를 읽고 결과를 합치는 `index_merge` 접근을 사용할 수 있다.

| 방식 | 하는 일 |
|---|---|
| Intersection | 여러 조건의 교집합 구성 |
| Union | 여러 조건의 합집합 구성 |
| Sort-Union | 행 ID를 정렬한 뒤 합집합 구성 |

서로 다른 컬럼의 OR 조건처럼 하나의 연속된 복합 인덱스 구간으로 처리하기 어려운 경우에 유용하다. 반면 반복되는 AND 조회는 조건에 맞는 복합 인덱스 하나가 여러 결과를 병합하는 비용을 줄일 수 있다.

`type=index_merge`, 선택된 인덱스 목록, `Extra`의 `Using union(...)` 같은 표시를 확인한다. 인덱스를 여러 개 사용한다고 해서 더 빠른 것은 아니다. 각 탐색의 행 수와 병합 비용까지 봐야 한다.

## MRR은 테이블을 다시 읽는 순서를 조정한다

세컨더리 인덱스 순서와 PK 순서가 다르면 실제 행을 읽을 때 여러 페이지를 오갈 수 있다. MRR은 찾은 PK를 버퍼에 모아 PK 순서로 정리한 뒤 행을 가져와 랜덤 접근을 줄인다.

ICP가 버릴 후보를 줄이고 커버링이 컬럼을 인덱스에서 얻도록 한다면, MRR은 남아 있는 행 조회의 순서를 개선한다. `Using MRR`로 선택 여부를 확인할 수 있다.

데이터가 메모리에 없는 대량 범위 조회에서 도움이 될 수 있다. 반대로 후보가 적거나 커버링 접근이면 이점이 작거나 적용할 필요가 없다. 적용은 비용으로 결정하며, MRR 자체가 쿼리의 `ORDER BY`를 만족시킨다는 뜻은 아니다. [MySQL MRR 문서](https://dev.mysql.com/doc/refman/8.4/en/mrr-optimization.html)

<figure class="mysql-figure">
  <strong class="mysql-figure-title">MRR이 바꾸는 행 조회 순서</strong>
  <ol class="mysql-flow">
    <li><span class="mysql-step">01</span><strong>세컨더리 인덱스 탐색</strong><span>조건에 맞는 후보의 PK를 얻음</span></li>
    <li><span class="mysql-step">02</span><strong>버퍼에 PK 모으기</strong><span>모은 PK를 순서대로 정리</span></li>
    <li><span class="mysql-step">03</span><strong>PK 순서로 본문 조회</strong><span>페이지를 오가는 랜덤 접근을 줄임</span></li>
  </ol>
  <figcaption>MRR은 읽을 행의 순서를 조정한다. 쿼리의 ORDER BY를 보장하는 기능은 아니다.</figcaption>
</figure>

## 함수 결과에 인덱스 만들기

일반 인덱스는 원래 컬럼 값의 순서로 저장된다. 조건에서 컬럼을 함수로 변환하면 그 순서로 탐색할 수 있는지 다시 확인해야 한다.

자료는 `LOWER(email)`에 대응하는 함수 인덱스를 예로 든다.

```sql
CREATE INDEX idx_member_lower_email
    ON member ((LOWER(email)));
```

표현식을 괄호로 한 번 더 감싼다. 내부적으로는 숨겨진 가상 생성 컬럼을 이용한다. 쿼리의 표현식과 타입이 맞아야 하며, 모든 함수와 표현식을 허용하지는 않는다. [MySQL 함수 인덱스 문서](https://dev.mysql.com/doc/refman/8.4/en/create-index.html#create-index-functional-key-parts)

이메일 검색이라면 문자 집합과 collation의 대소문자 비교 규칙, 기존 유니크 인덱스도 먼저 확인할 필요가 있다. 이미 원하는 비교가 가능하다면 함수와 새 인덱스를 추가할 이유가 줄어든다. 함수 인덱스를 만들었다고 자동으로 커버링 접근까지 보장되지는 않는다.

## 숨김 인덱스로 조회 의존성 확인하기

삭제 후보를 `INVISIBLE`로 바꾸면 인덱스를 유지한 채 일반적인 옵티마이저 선택에서 제외할 수 있다. 앞에서 만든 함수 인덱스로 문법을 확인할 수 있다.

```sql
ALTER TABLE member ALTER INDEX idx_member_lower_email INVISIBLE;

-- 영향 확인 후 다시 사용하도록 복원
ALTER TABLE member ALTER INDEX idx_member_lower_email VISIBLE;
```

숨김 상태에서도 인덱스 갱신과 공간 비용은 남는다. 유니크 제약도 유지된다. 따라서 이 기능으로 확인하는 것은 주로 인덱스가 없을 때의 조회 계획이지, 삭제 후의 쓰기 성능 개선이 아니다. PK나 암묵적으로 PK 역할을 하는 인덱스에는 제약이 있다. [MySQL Invisible Indexes 문서](https://dev.mysql.com/doc/refman/8.4/en/invisible-indexes.html)

실제 삭제 전에는 평소 조회뿐 아니라 주기적인 배치와 리포트도 확인해야 한다. 인덱스가 다른 복합 인덱스의 접두사와 겹쳐도 외래 키 의존성, 유일성, 크기 차이까지 확인하고 판단한다.

## 정렬 방향이 섞인 인덱스

전체가 오름차순인 인덱스는 역방향으로 읽어 전체 내림차순에 대응할 수 있다. 하지만 일부 컬럼만 방향이 다르면 별도 구성이 필요할 수 있다.

```sql
CREATE INDEX idx_product_cate_asc_price_desc
    ON product (category_id ASC, price DESC);
```

`ORDER BY category_id ASC, price DESC`와 같은 정렬을 지원하기 위한 구성이다. 앞쪽 컬럼이 동등 조건으로 고정되는지에 따라서도 필요한 정렬 방향이 달라지므로, SQL과 함께 확인해야 한다.

## 힌트는 선택을 제한한다

MySQL 8.4에서는 `INDEX`, `NO_INDEX`, `JOIN_ORDER` 같은 옵티마이저 힌트를 사용할 수 있다. 다음은 자료의 복합 인덱스 예제를 이용한 진단용 비교다.

```sql
CREATE INDEX idx_product_cate_status_price
    ON product (category_id, product_status, price);

EXPLAIN
SELECT /*+ INDEX(p idx_product_cate_status_price) */ *
FROM product p
WHERE p.category_id = 11
  AND p.product_status = 'ACTIVE'
  AND p.price BETWEEN 10000 AND 50000;

SHOW WARNINGS;
```

테이블 별칭을 사용했다면 힌트에도 별칭을 쓴다. 힌트가 적용됐는지 실행 계획과 경고를 확인해야 한다.

`USE INDEX`는 사용할 인덱스 후보를 제한하지만 풀 스캔을 허용한다. `FORCE INDEX`와 이에 대응하는 `INDEX()`는 인덱스 사용을 더 강하게 유도한다. 서로 같은 의미로 바꿔 쓰면 안 된다.

힌트를 고정하면 데이터가 늘거나 분포가 바뀌어도 선택을 제한한다. 우선 조건, 인덱스 구성, 통계를 확인하고, 힌트가 필요하다면 적용 근거와 다시 검토할 조건을 남긴다.

## 읽기 개선과 유지 비용을 함께 보기

행을 넣거나 삭제하면 관련 인덱스도 갱신해야 한다. 수정할 때도 변경한 컬럼과 PK에 따라 인덱스 작업이 발생한다. 인덱스가 많고 넓을수록 저장 공간과 버퍼 풀 사용량, 변경 비용이 커질 수 있다.

새 인덱스를 결정할 때는 쿼리의 호출 빈도와 줄일 수 있는 작업량을 본다. 일회성 적재라면 데이터를 넣은 뒤 보조 인덱스를 일괄 생성하는 방법도 있지만, 제약 유지와 서비스 중 가용성을 함께 고려해야 한다. 읽기 쿼리 하나의 측정값만으로 운영 인덱스를 결정하기는 어렵다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 11장.

[이전: ICP, 커버링 인덱스, 스킵 스캔]({{ '/mysql-performance/07-icp-covering-skip-scan/' | relative_url }}) · [다음: 옵티마이저의 통계와 히스토그램]({{ '/mysql-performance/09-statistics-histograms/' | relative_url }})
