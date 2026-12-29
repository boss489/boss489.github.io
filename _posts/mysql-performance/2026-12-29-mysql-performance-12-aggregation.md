---
title: "MySQL 성능 최적화 12. GROUP BY와 사전 집계 테이블"
permalink: /mysql-performance/12-aggregation/
date: 2026-12-29T09:11:00+09:00
categories: [mysql]
tags: [mysql, performance, aggregation, index]
description: "인덱스를 이용한 GROUP BY, VIP 주문 통계의 스트리밍 집계, 사전 집계를 검토할 시점을 정리한다."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

조인에 커버링 인덱스를 적용해도 집계할 행 수는 그대로일 수 있다. 행을 빨리 찾는 문제를 해결했다면, 다음에는 그 행을 어떻게 묶고 얼마나 많이 계산하는지 살펴봐야 한다.

## GROUP BY에 인덱스 순서를 이용하기

같은 그룹의 값이 연속해서 들어오면 그룹 경계를 따라 집계할 수 있다. 인덱스로 이 순서를 공급할 수 있는지, 집계 함수가 어떤 값을 필요로 하는지에 따라 접근 방식이 달라진다.

| 방식 | 읽는 범위 | 대표적인 경우 |
|---|---|---|
| 루스 인덱스 스캔 | 그룹별 필요한 일부 키 | 조건을 만족하는 `MIN`, `MAX` 조회 |
| 타이트 인덱스 스캔 | 범위 안의 키 또는 전체 키 | 각 행을 세거나 더해야 하는 집계 |

예를 들어 다음 인덱스와 쿼리를 생각할 수 있다.

```sql
CREATE INDEX idx_product_cat_price
    ON product (category_id, price);

EXPLAIN
SELECT category_id, MIN(price)
FROM product
GROUP BY category_id;
```

각 카테고리의 최저 가격은 해당 그룹의 시작 부분에서 찾을 수 있다. 루스 인덱스 스캔이 선택되면 모든 상품을 하나씩 읽을 필요가 줄어든다. `Using index for group-by`를 확인한다.

반면 일반적인 `COUNT(*)`나 `SUM(price)`로 모든 행을 세거나 합산하려면 그룹 안의 행을 읽어야 한다. 이때도 인덱스 순서를 따라 읽으면 임시 테이블을 이용한 그룹핑을 줄일 수 있다. 루스 인덱스 스캔에는 단일 테이블, 인덱스 접두사와 그룹 키의 관계 등 조건이 있다. [MySQL GROUP BY 최적화 문서](https://dev.mysql.com/doc/refman/8.4/en/group-by-optimization.html)

`GROUP BY`만으로 최종 출력 순서가 보장되지는 않는다. 필요한 결과 순서는 별도의 `ORDER BY`로 명시한다.

## VIP 주문 통계의 남은 집계 비용

[조인 최적화 글]({{ '/mysql-performance/10-join-optimization/' | relative_url }})에서는 다음 인덱스로 회원과 주문을 커버링했다.

```text
member: (grade, member_name)
orders: (member_id, total_price)
```

쿼리는 VIP 회원별 주문 건수와 금액 합계를 구한다.

```sql
SELECT m.member_id, m.member_name, m.grade,
       COUNT(o.order_id) AS order_count,
       SUM(o.total_price) AS total_spent
FROM member m
JOIN orders o ON m.member_id = o.member_id
WHERE m.grade = 'VIP'
GROUP BY m.member_id, m.member_name, m.grade
ORDER BY total_spent DESC
LIMIT 20;
```

회원 인덱스에서 `grade`를 고정하면 그다음 순서는 `member_name`이다. PK인 `member_id`가 포함돼 있어도 이름 뒤에 있으므로 회원 ID순 입력과는 다르다.

자료의 이 계획에는 `Aggregate using temporary table`과 임시 결과를 읽는 노드가 나타난다. 커버링으로 줄인 것은 본문 조회 비용이고, 집계 방식은 별도로 살펴봐야 한다.

## 그룹 키에 맞춰 컬럼 순서 바꾸기

```sql
CREATE INDEX idx_member_grade_id_name
    ON member (grade, member_id, member_name);
```

`grade = 'VIP'`로 선두 값이 고정되면 회원 ID순으로 입력을 공급할 수 있다. 회원 이름도 포함돼 있어 커버링을 유지한다. 주문 쪽은 앞에서 만든 `(member_id, total_price)` 인덱스를 사용한다.

자료에서는 이 변경 뒤 실행 계획이 `Group aggregate`를 이용하는 형태로 바뀌었다. 회원별로 들어오는 주문을 이어서 합산하고 다음 회원으로 넘어갈 수 있다.

이를 인덱스만 만들면 항상 임시 테이블이 사라진다는 규칙으로 쓰면 안 된다. 실제 조인 순서와 연산자가 그 입력 순서를 활용하는지 확인해야 한다. 표 형식의 `Extra`와 함께 TREE 형식의 집계 노드를 읽는다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">회원 인덱스의 순서가 집계에 미치는 영향</strong>
  <div class="mysql-compare">
    <div class="mysql-panel">
      <strong>(grade, member_name)</strong>
      <div class="mysql-node">VIP 회원을 이름순으로 공급</div>
      <span class="mysql-arrow" aria-hidden="true">↓</span>
      <div class="mysql-node">회원 ID별 임시 집계 상태 관리</div>
      <span class="mysql-arrow" aria-hidden="true">↓</span>
      <div class="mysql-node">집계 결과를 읽고 금액순 정렬</div>
    </div>
    <div class="mysql-panel">
      <strong>(grade, member_id, member_name)</strong>
      <div class="mysql-node mysql-leaf">VIP 회원을 ID순으로 공급</div>
      <span class="mysql-arrow" aria-hidden="true">↓</span>
      <div class="mysql-node mysql-leaf">회원별 입력을 이어서 합산</div>
      <span class="mysql-arrow" aria-hidden="true">↓</span>
      <div class="mysql-node">집계 결과를 금액순 정렬</div>
    </div>
  </div>
  <figcaption>원자료에서 관측한 두 실행 계획이다. 인덱스 순서를 바꿔도 선택한 조인과 집계 연산자가 그 순서를 활용하는지 확인해야 한다.</figcaption>
</figure>

## 집계 결과의 정렬은 남을 수 있다

`total_spent`는 실행 중 계산한 `SUM(o.total_price)`다. 원본 테이블의 인덱스가 회원별 합계 순서를 미리 가지고 있지는 않으므로, 집계 후 금액순으로 정렬하는 작업은 남는다.

정렬 대상은 원본 주문 전체가 아니라 회원별 집계 결과다. 원자료 16장의 비교에서는 다음과 같은 관측값이 나온다.

| 단계 | 완료 시간 | 조인 결과 행 수 |
|---|---:|---:|
| 양쪽 커버링, 임시 테이블 집계 | 약 463ms | 599,879 |
| 회원 인덱스 순서 변경, 스트리밍 집계 | 약 294ms | 599,879 |

앞 글의 14장 측정과는 별도 실행 결과다. 두 값을 한 번의 동일한 측정처럼 섞지 않고, 이 비교에서는 같은 약 60만 행을 처리하면서 집계 방식이 달라졌다는 점을 본다.

최종 계획에 `Sort`가 남아도 전체 병목이라고 단정할 수 없다. 자료에서는 집계까지 필요한 시간이 대부분이었고 마무리 정렬의 추가 비용은 상대적으로 작았다.

## 인덱스로 줄이기 어려운 집계량

회원별 주문을 조회할 때마다 합산한다면 관련 주문을 읽는 작업이 필요하다. 커버링과 스트리밍으로 행당 비용을 줄여도 매번 약 60만 행을 처리하는 요구 자체는 남는다.

같은 집계를 자주 요청하고 응답 시간이 요구 수준에 미치지 못한다면 사전 집계 테이블을 검토할 수 있다. 회원별 주문 수와 금액 합계를 미리 계산해 저장하고 조회에서는 그 결과를 사용한다.

계산을 다른 시점으로 옮기면 읽기는 단순해지지만, 주문 생성·취소·금액 변경을 집계에 반영해야 한다. 원본과 집계가 어긋났을 때 확인하고 다시 계산할 방법도 필요하다.

| 갱신 방식 | 고려할 점 |
|---|---|
| 주기적인 배치 집계 | 구현과 재계산 범위, 허용 가능한 조회 지연 |
| 변경분의 증분 반영 | 중복·누락 처리, 취소와 정정 반영 |
| 원본 변경과 함께 갱신 | 트랜잭션 범위와 쓰기 경합 |

원자료의 사전 집계 시간은 이 글에서 구현하거나 재현한 벤치마크가 아니므로 성능 목표로 제시하지 않는다. 여기서 판단할 것은 조회 빈도와 허용 지연이 집계 유지 비용을 감당할 만큼 큰지다.

드물게 실행하는 통계라면 현재 쿼리로 충분할 수 있다. 자주 읽는 화면에서 같은 계산을 반복한다면 집계 시점을 옮길 이유가 생긴다. 실행 계획으로 줄일 수 있는 작업을 먼저 확인하고, 남은 계산량과 서비스 요구를 기준으로 구조 변경을 결정한다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 15~17장.

[이전: 깊은 OFFSET과 커서 페이징]({{ '/mysql-performance/11-pagination/' | relative_url }}) · [시리즈 목차]({{ '/mysql-performance/' | relative_url }})
