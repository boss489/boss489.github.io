---
title: "MySQL 성능 최적화 05. B+Tree와 InnoDB 인덱스 구조"
permalink: /mysql-performance/05-index-structure/
date: 2026-12-29T09:04:00+09:00
categories: [mysql]
tags: [mysql, performance, innodb, index]
description: "B+Tree의 페이지 구조와 클러스터드·세컨더리 인덱스의 차이로 PK 설계와 대량 조회 비용을 이해한다."
---

[시리즈 목차]({{ '/mysql-performance/' | relative_url }})

인덱스로 한 행을 찾는 것은 빠르다. 그런데 같은 인덱스로 수십만 행을 가져오면 풀 테이블 스캔보다 느릴 수 있다. 이 차이는 InnoDB가 인덱스와 실제 행을 어떻게 저장하는지 보면 이해할 수 있다.

## B+Tree는 페이지에 여러 키를 담는다

메모리 자료 구조에서는 비교 횟수가 중요하지만, 디스크에 있는 데이터를 찾을 때는 읽어야 하는 페이지 수도 중요하다. B+Tree는 한 노드에 여러 검색 키와 자식 포인터를 담아 트리의 높이를 낮춘다.

루트와 중간 노드는 탐색 방향을 정하고, 리프 노드에 실제 레코드를 저장한다. 리프 페이지는 키 순서로 연결돼 있어 시작 위치를 찾은 뒤 인접한 키를 따라 범위를 읽을 수 있다.

여기서 리프에 저장하는 레코드의 내용은 인덱스 종류마다 다르다.

| 종류 | 리프에 저장하는 내용 |
|---|---|
| 클러스터드 인덱스 | 행 데이터 |
| 세컨더리 인덱스 | 인덱스 키와 해당 행의 PK |

버퍼 풀에 상위 페이지가 있으면 그 부분은 메모리에서 읽는다. 트리 높이가 곧 디스크 읽기 횟수는 아니며, 높이도 데이터 크기와 키 크기에 따라 달라진다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">B+Tree의 탐색과 범위 읽기</strong>
  <div class="mysql-tree">
    <div class="mysql-node"><strong>루트 페이지</strong><span>검색 키로 다음 경로 선택</span></div>
    <span class="mysql-arrow" aria-hidden="true">↙　↘</span>
    <div class="mysql-branches">
      <div>
        <div class="mysql-node"><strong>중간 페이지</strong><span>작은 키 구간</span></div>
        <span class="mysql-arrow" aria-hidden="true">↓</span>
        <div class="mysql-node mysql-leaf"><strong>리프 페이지들</strong><span>키 순서로 레코드 저장</span></div>
      </div>
      <div>
        <div class="mysql-node"><strong>중간 페이지</strong><span>큰 키 구간</span></div>
        <span class="mysql-arrow" aria-hidden="true">↓</span>
        <div class="mysql-node mysql-leaf"><strong>리프 페이지들</strong><span>키 순서로 레코드 저장</span></div>
      </div>
    </div>
    <p>리프 페이지는 서로 연결된다. 범위 조회는 시작 위치를 찾은 뒤 이 연결을 따라 읽는다.</p>
  </div>
  <figcaption>구조를 단순화한 그림이다. 각 노드는 여러 키를 담는 페이지이며 실제 높이와 분기 수는 달라질 수 있다.</figcaption>
</figure>

## 클러스터드 인덱스는 행을 담는다

InnoDB는 보통 PK를 클러스터드 인덱스 키로 사용한다. PK가 없다면 적합한 `UNIQUE NOT NULL` 인덱스를 찾고, 그것도 없으면 내부 행 ID로 숨겨진 클러스터드 인덱스를 만든다. 한 테이블에는 하나의 클러스터드 인덱스가 있다. [MySQL 공식 문서](https://dev.mysql.com/doc/refman/8.4/en/innodb-index-types.html)

```sql
SELECT *
FROM orders
WHERE order_id = 100;
```

PK로 리프에 도착하면 그곳에서 행을 얻는다. PK 범위 조회도 같은 구조를 따라 읽는다.

흔히 이를 PK 순서로 데이터가 저장된다고 설명한다. 다만 디스크의 물리 주소가 항상 빈틈없이 연속된다는 뜻은 아니다. 페이지 분할과 재사용이 있어도 인덱스의 논리적 키 순서는 유지된다.

## 세컨더리 인덱스는 PK를 거쳐 행을 찾는다

`orders(member_id)` 인덱스로 회원의 주문을 찾는다고 하자.

```sql
SELECT order_id, member_id, total_price
FROM orders
WHERE member_id = 2940001;
```

이 인덱스에는 `member_id`와 PK인 `order_id`가 있다. `total_price`가 필요하므로 찾은 PK를 이용해 클러스터드 인덱스를 다시 조회한다.

접근은 두 단계다.

1. 세컨더리 인덱스에서 조건에 맞는 PK를 찾는다.
2. 그 PK로 클러스터드 인덱스의 행을 읽는다.

한 행을 읽을 때는 작은 비용이어도 후보가 많으면 반복 비용이 커진다. 서로 다른 PK 페이지를 찾아다니면 메모리에 없는 페이지를 여러 번 읽어야 할 수도 있다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">세컨더리 인덱스에서 주문 금액을 가져오는 경로</strong>
  <ol class="mysql-flow">
    <li><span class="mysql-step">01 · 검색</span><strong>member_id로 탐색</strong><span>세컨더리 인덱스에서 회원의 주문을 찾음</span></li>
    <li><span class="mysql-step">02 · 연결</span><strong>order_id 획득</strong><span>인덱스에 포함된 PK를 읽음</span></li>
    <li><span class="mysql-step">03 · 본문</span><strong>PK로 다시 탐색</strong><span>클러스터드 인덱스에서 total_price를 읽음</span></li>
  </ol>
  <figcaption>금액이 인덱스에 없을 때의 접근이다. 필요한 컬럼을 인덱스에서 모두 얻으면 본문에서 컬럼을 가져오는 단계를 줄일 수 있다.</figcaption>
</figure>

## 커버링 여부는 쿼리가 결정한다

같은 인덱스라도 조회 컬럼을 줄이면 경로가 달라진다.

```sql
SELECT order_id, member_id
FROM orders
WHERE member_id = 2940001;
```

필요한 컬럼이 모두 인덱스에 있다. 실행 계획에서 `Using index` 또는 `Covering index lookup`을 확인할 수 있는 경우다.

커버링 인덱스는 별도의 인덱스 종류를 만드는 문법이 아니다. 특정 쿼리에 필요한 컬럼을 인덱스가 모두 제공하는 관계를 뜻한다. SELECT 목록이나 조건이 바뀌면 같은 인덱스가 더 이상 커버링하지 못할 수 있다.

## PK의 크기와 삽입 순서

PK는 모든 세컨더리 인덱스에 포함되므로 PK가 커지면 인덱스들의 저장 공간도 늘어난다. 짧고 안정적인 키를 선택할 이유다.

순차 증가하는 PK는 새 행을 주로 오른쪽 끝에 추가한다. 랜덤 PK는 여러 위치에 삽입하므로 이미 찬 페이지를 나누고 더 많은 페이지를 다룰 수 있다. 순차 키도 페이지 할당과 분할이 완전히 사라지는 것은 아니다.

자료는 일반적인 서비스 테이블에서 `BIGINT AUTO_INCREMENT`를 사용하고 이메일 같은 업무 식별자는 별도 유니크 인덱스로 두는 구성을 설명한다. 실제 타입은 예상 건수와 키 발급 요구를 함께 보고 정한다. 업무 식별자의 값이 바뀌더라도 PK까지 변경하지 않도록 분리할 수 있다.

분산 환경에서 UUID 같은 키가 필요하다면 저장 크기와 삽입 순서를 같이 검토해야 한다. 식별자의 생성 요구를 무시하고 순차 키 하나로 통일할 문제는 아니다.

## 풀 스캔이 더 저렴한 경우

많은 행을 조회할 때 세컨더리 인덱스를 읽고 PK로 반복 접근하는 비용이 커질 수 있다. 이때는 클러스터드 인덱스의 리프를 훑는 풀 스캔이 더 저렴할 수 있다.

이 손익분기점을 전체 행의 특정 비율로 고정해서 외우면 안 된다. 조회 컬럼, 행 크기, 커버링 여부, 버퍼 풀 상태, 저장 장치에 따라 달라진다. 인덱스를 선택하지 않았다는 사실만으로 옵티마이저가 틀렸다고 할 수 없는 이유다.

Oracle이나 PostgreSQL의 일반적인 힙 테이블은 인덱스가 행 위치를 참조하는 구조여서 InnoDB의 PK 재탐색과 접근 방식이 다르다. 다른 DB에서 사용하던 인덱스 비용에 대한 감각을 그대로 적용하기보다 현재 엔진의 실행 계획을 확인해야 한다.

출처: 김영한, 「실전 데이터베이스 - 성능 최적화와 고급 기능편」, `db5-v20260728`, 7~8장.

[이전: 주문 조회로 이해하는 복합 인덱스]({{ '/mysql-performance/04-composite-index/' | relative_url }}) · [다음: 상품 검색의 정렬과 LIMIT 최적화]({{ '/mysql-performance/06-order-by-limit/' | relative_url }})
