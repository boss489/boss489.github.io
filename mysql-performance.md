---
title: "MySQL 성능 최적화 정리"
layout: page
permalink: /mysql-performance/
---

느린 쿼리를 고칠 때는 인덱스 사용 여부만으로 판단하기 어렵다. 몇 행을 읽고 버렸는지, 테이블을 몇 번 다시 조회했는지, 정렬과 집계가 어디서 일어나는지를 함께 봐야 한다.

김영한의 「실전 데이터베이스 - 성능 최적화와 고급 기능편」 수업 자료 `db5-v20260728`을 바탕으로, 진단부터 인덱스 설계와 집계 구조 변경까지 12편으로 정리했다. 기준 환경은 MySQL 8.4와 InnoDB다.

<figure class="mysql-figure">
  <strong class="mysql-figure-title">쿼리 튜닝에서 줄여가는 작업</strong>
  <ol class="mysql-flow">
    <li><span class="mysql-step">01 · 진단</span><strong>실제로 한 일 확인</strong><span>실행 계획, 행 수, 반복 횟수</span></li>
    <li><span class="mysql-step">02 · 접근 경로</span><strong>읽고 버리는 행 줄이기</strong><span>복합 인덱스, ICP, 커버링</span></li>
    <li><span class="mysql-step">03 · 처리 방식</span><strong>정렬과 집계 개선</strong><span>조기 종료, 커서, 스트리밍 집계</span></li>
    <li><span class="mysql-step">04 · 구조 검토</span><strong>반복 계산 줄이기</strong><span>필요하면 사전 집계와 갱신 방식 검토</span></li>
  </ol>
  <figcaption>원자료의 설명을 바탕으로 재구성한 HTML 도식이다. 각 단계의 변경 뒤에는 같은 조건으로 다시 측정한다.</figcaption>
</figure>

## 글 목록

| 순서 | 글 | 다루는 내용 |
|---|---|---|
| 01 | [쿼리 실행 흐름과 실습 데이터]({{ '/mysql-performance/01-architecture/' | relative_url }}) | MySQL 서버, 버퍼 풀, 데이터 분포 |
| 02 | [EXPLAIN으로 실행 계획 읽기]({{ '/mysql-performance/02-explain/' | relative_url }}) | 접근 방식, 인덱스, 추정 행 수, Extra |
| 03 | [EXPLAIN ANALYZE로 실제 병목 찾기]({{ '/mysql-performance/03-explain-analyze/' | relative_url }}) | actual time, rows, loops, Top-N, 조기 종료 |
| 04 | [주문 조회로 이해하는 복합 인덱스]({{ '/mysql-performance/04-composite-index/' | relative_url }}) | 풀 스캔 진단, 동등 조건과 범위 조건 |
| 05 | [B+Tree와 InnoDB 인덱스 구조]({{ '/mysql-performance/05-index-structure/' | relative_url }}) | 클러스터드 인덱스, 세컨더리 인덱스, PK 설계 |
| 06 | [상품 검색의 정렬과 LIMIT 최적화]({{ '/mysql-performance/06-order-by-limit/' | relative_url }}) | 필터링과 정렬의 선택, 데이터 분포 |
| 07 | [ICP, 커버링 인덱스, 스킵 스캔]({{ '/mysql-performance/07-icp-covering-skip-scan/' | relative_url }}) | 테이블 접근과 인덱스 스캔량 줄이기 |
| 08 | [인덱스 머지, MRR, 인덱스 운영]({{ '/mysql-performance/08-index-features/' | relative_url }}) | 함수 인덱스, 숨김 인덱스, 정렬 방향, 힌트 |
| 09 | [옵티마이저의 통계와 히스토그램]({{ '/mysql-performance/09-statistics-histograms/' | relative_url }}) | 비용 추정, 통계 갱신, 편향된 데이터 |
| 10 | [조인에서 반복되는 테이블 접근 줄이기]({{ '/mysql-performance/10-join-optimization/' | relative_url }}) | NLJ, 해시 조인, VIP 주문 통계 |
| 11 | [깊은 OFFSET과 커서 페이징]({{ '/mysql-performance/11-pagination/' | relative_url }}) | filesort, 지연 조인, 복합 커서 |
| 12 | [GROUP BY와 사전 집계 테이블]({{ '/mysql-performance/12-aggregation/' | relative_url }}) | 루스·타이트 인덱스 스캔, 스트리밍 집계 |

## 예제를 읽기 전에

SQL은 자료의 `shop` 스키마와 테이블을 전제로 한다. 각 글의 인덱스는 해당 문제를 비교하기 위한 후보이므로 모든 인덱스를 한꺼번에 추가하는 설치 순서는 아니다. 인덱스 이름과 컬럼 구성을 확인하면서 예제를 읽으면 된다.

본문에 실린 실행 시간과 행 수는 수업 자료의 관측값이다. 이 글을 작성하면서 같은 데이터를 적재해 다시 측정한 결과는 아니다. 실행 계획은 서버 설정, 통계, 버퍼 풀 상태, 데이터 분포에 따라 달라질 수 있다.

## 원자료와 글의 대응

| 원자료 | 정리한 글 |
|---|---|
| 0. 목차, 17. 다음으로 | 시리즈 구성과 튜닝의 판단 기준 |
| 1. 강의 소개와 수업 자료, 2. 실습 환경 구성, 3. 데이터베이스 성능과 MySQL 아키텍처 | 01 |
| 4. 실행 계획 1 - EXPLAIN 완전 정복 | 02 |
| 5. 실행 계획 2 - ANALYZE 완전 정복 | 03 |
| 6. 실전 튜닝 1 - 풀 테이블 스캔 진단과 복합 인덱스 기초 | 04 |
| 7. 인덱스 내부 구조 1 - B+Tree, 8. 인덱스 내부 구조 2 - 클러스터드, 세컨더리 인덱스 | 05 |
| 9. 실전 튜닝 2 - Using filesort 진단과 조기 종료 | 06 |
| 10. 인덱스 심화 1 - ICP, 커버링, 스킵 스캔 | 07 |
| 11. 인덱스 심화 2 - 머지, MRR, 신기능, 힌트, 운영 | 08 |
| 12. 옵티마이저와 히스토그램 | 09 |
| 13. 조인 최적화, 14. 실전 튜닝 3 - 조인 랜덤 액세스 진단과 커버링 인덱스 | 10 |
| 15. 정렬, 페이징, 그룹핑 최적화 | 11, 12 |
| 16. 실전 튜닝 4 - 스트리밍 집계와 사전 집계 테이블 | 12 |

반복되는 실습 설명을 묶고, 버전별 동작과 해석에 주의가 필요한 부분에는 MySQL 8.4 공식 문서 링크를 덧붙였다.
