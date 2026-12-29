---
title: "MySQL 성능 최적화 10. 조인에서 반복되는 테이블 접근 줄이기"
permalink: /mysql-performance/10-join-optimization/
date: 2026-12-29T09:09:00+09:00
categories: [mysql]
tags: [mysql, performance, join, index]
description: "중첩 루프 조인과 해시 조인의 차이를 보고, VIP 회원 주문 통계에서 커버링 인덱스로 반복 접근 비용을 줄인다."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

조인 안쪽의 인덱스 조회가 한 번에 빠르게 끝나더라도 수만 번 반복되면 전체 비용이 커진다. 조인을 볼 때는 선행 결과가 몇 행인지, 그 행마다 후행 테이블에서 어떤 작업을 하는지를 함께 읽어야 한다.

## 중첩 루프 조인과 loops

중첩 루프 조인(NLJ)은 선행 테이블의 행을 읽고 그 값으로 후행 테이블에서 일치하는 행을 찾는 과정을 반복한다. 선행 테이블을 드라이빙 테이블, 후행 테이블을 드리븐 테이블이라고도 한다.

선행 결과가 많으면 후행 접근 횟수도 많아진다. 후행 조인 키의 인덱스는 반복 탐색의 범위를 줄이고, 커버링 인덱스는 행 본문을 다시 읽는 비용을 줄일 수 있다.

`EXPLAIN ANALYZE`에서 후행 노드의 `loops`를 먼저 확인한다. `rows=10 loops=60000`이라면 반복당 약 10행을 반환하는 작업을 6만 번 수행한 것이다. `ref`라는 접근 유형만 보고 충분히 빠르다고 판단할 수 없다.

## 해시 조인과 선택 조건

MySQL 8.4에서는 조인 조건에 적절한 인덱스를 적용할 수 없는 경우 등에 해시 조인을 사용할 수 있다. 한쪽 입력으로 해시 테이블을 만들고 다른 쪽 입력의 조인 키를 대조한다.

이 방식은 인덱스 없는 단순 중첩 루프의 반복 스캔을 줄일 수 있지만, 해시 테이블을 만들고 저장하는 비용이 있다. 메모리가 부족하면 디스크 작업도 발생할 수 있다. 실행 계획에서 `Hash`와 해시 조인 노드, 입력 행 수를 확인한다. [MySQL Hash Join 문서](https://dev.mysql.com/doc/refman/8.4/en/hash-joins.html)

인덱스가 없다는 이유만으로 실제 계획이 반드시 반복 풀 스캔이라고 가정하거나, 해시 조인이 언제나 더 빠르다고 판단하면 안 된다. 선택한 알고리즘부터 확인해야 한다.

## VIP 회원별 주문 통계

자료의 예제는 VIP 회원별 주문 건수와 금액을 계산한 뒤 합계가 큰 회원 20명을 가져온다.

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

INNER JOIN이므로 주문이 없는 회원은 결과에서 제외된다. 튜닝 과정에서도 이 결과의 의미를 유지해야 한다.

초기 인덱스에는 `orders(member_id)`가 있지만 `member(grade)`는 없다. 회원에서 VIP를 찾는 비용과, 각 회원의 주문 금액을 읽는 비용을 나눠 본다.

## 선행 테이블의 범위 줄이기

```sql
CREATE INDEX idx_member_grade ON member (grade);
```

등급으로 VIP 회원을 찾을 수 있다. 하지만 반환할 `member_name`은 인덱스에 없어 회원 본문을 읽어야 한다. 다음 구성은 그 조회까지 커버한다.

```sql
CREATE INDEX idx_member_grade_name
    ON member (grade, member_name);
```

PK인 `member_id`는 세컨더리 인덱스에 포함된다. 자료에서는 이 변경으로 회원 쪽 읽기는 빨라졌지만 전체 쿼리에는 약 2.62초가 걸렸다. 주문 쪽의 반복 접근이 남아 있었기 때문이다.

## 후행 테이블의 반복 비용 줄이기

`orders(member_id)`로 주문을 찾더라도 `SUM(total_price)`를 계산하려면 행 본문에서 금액을 가져와야 한다. 다음 인덱스는 이 쿼리에 필요한 값을 제공한다.

```sql
CREATE INDEX idx_orders_member_price
    ON orders (member_id, total_price);
```

조인 키와 금액이 있고, PK인 `order_id`도 포함된다. 주문 수와 합계를 인덱스의 값으로 계산할 수 있다.

자료 14장의 관측 결과는 다음과 같다. 각 행은 단계별 비교이며 이 글에서 재측정한 결과는 아니다.

| 단계 | 완료 시간 |
|---|---:|
| 초기 계획 | 3,230ms |
| 회원 등급 인덱스 | 2,667ms |
| 회원 커버링 인덱스 | 2,620ms |
| 주문 커버링 인덱스까지 적용 | 436ms |

읽어야 하는 주문의 수는 크게 달라지지 않았다. 달라진 것은 그 주문마다 필요한 컬럼을 얻는 경로다. 양쪽 노드가 커버링 접근을 하는지와 후행 노드의 반복당 시간이 줄었는지를 함께 확인한다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">작은 조회도 반복되면 큰 비용이 된다</strong>
  <div class="mysql-node"><strong>VIP 회원 60,000명</strong><span>회원 한 명마다 주문 인덱스 조회를 반복</span></div>
  <span class="mysql-arrow" aria-hidden="true">↓</span>
  <div class="mysql-compare">
    <div class="mysql-panel">
      <strong>orders(member_id)</strong>
      <div class="mysql-node">주문 PK 찾기</div>
      <span class="mysql-arrow" aria-hidden="true">↓</span>
      <div class="mysql-node">주문 본문에서 total_price 읽기</div>
      <p>주문마다 반복되는 본문 조회 비용이 누적된다.</p>
    </div>
    <div class="mysql-panel">
      <strong>orders(member_id, total_price)</strong>
      <div class="mysql-node mysql-leaf">인덱스에서 주문 PK와 금액 얻기</div>
      <p>집계에 필요한 값을 인덱스에서 읽는다. 합산할 주문 수는 그대로다.</p>
    </div>
  </div>
  <figcaption>원자료에서는 약 60만 주문이 집계에 입력된다. 커버링의 효과는 이 행들을 읽는 경로와 반복당 비용에서 확인한다.</figcaption>
</figure>

## 조인 순서는 필터 이후를 기준으로 본다

옵티마이저는 통계와 비용을 바탕으로 조인 순서를 선택한다. SQL의 FROM에 먼저 적은 테이블이 항상 먼저 실행되는 것은 아니다.

테이블 전체 크기보다 각 조건을 적용한 뒤 남을 행 수가 중요하다. VIP는 회원 수가 적어도 회원당 주문 수는 많으므로, 전역 평균으로 계산한 주문 수와 실제가 어긋날 수 있다. 조인 순서가 의심되면 통계와 히스토그램, 연결되는 키의 인덱스를 확인한다.

## 남은 병목으로 넘어가기

주문을 빨리 읽게 된 뒤에도 회원별 집계와 금액순 정렬은 남는다. 이 시점에는 `Using temporary`를 없앨 수 있는지, 그룹별 입력 순서를 만들 수 있는지 살펴본다.

중복처럼 보이는 기존 인덱스를 정리할 때도 다른 쿼리를 확인해야 한다. `(member_id, total_price)`가 `(member_id)`로 검색하는 역할을 포함하더라도, 더 작은 인덱스의 비용이나 외래 키 의존성이 남을 수 있다. 새 인덱스 하나를 추가했다고 기존 인덱스를 곧바로 삭제하는 것은 별개의 판단이다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 13~14장.

[이전: 옵티마이저의 통계와 히스토그램]({{ '/mysql-performance/09-statistics-histograms/' | relative_url }}) · [다음: 깊은 OFFSET과 커서 페이징]({{ '/mysql-performance/11-pagination/' | relative_url }})
