// 둘러보기(#tour)의 예시에서 예시 결과(#/example/…)로 갔다가 뒤로 가기로 같은 단계에 돌아오는 길.
// DOM을 쓰지 않으며 방문 기록(history)과 저장소를 밖에서 받아 node 테스트로 확인한다.
// 예시 링크를 누르면 지금 화면의 방문 기록에 둘러보기 번호를 적고, 둘러보기의 상태(단계, 다 보면 어디로 갈지, 읽던 위치)를 이 탭의 저장소에 남긴다.
// 예시 결과의 방문 기록에는 어느 둘러보기에서 왔는지 적는다. 새 방문 기록을 따로 쌓지 않아 브라우저의 뒤로·앞으로 가기와 어긋나지 않는다.
// 남기는 둘러보기는 하나뿐이다. 사용자가 둘러보기를 닫으면(×·바깥·Esc·건너뛰기·다 봤어요) 지워서 그 뒤로는 뒤로 가기로 되살리지 않는다.
// 둘러보기를 거치지 않고 연 예시 결과(주소 입력·공유)에는 적힌 것이 없으니 기존처럼 요청·결과로 돌아간다.

export const TOUR_BACK_KEY = "agentlint:tour-back";

export function createTourBack({ history, storage }) {
  let kept = null; // { id, then, at, top }
  try {
    const saved = JSON.parse(storage.getItem(TOUR_BACK_KEY));
    if (saved?.id) kept = saved;
  } catch {}

  function save(next) {
    kept = next;
    try {
      if (next) storage.setItem(TOUR_BACK_KEY, JSON.stringify(next));
      else storage.removeItem(TOUR_BACK_KEY);
    } catch {} // 저장소를 쓸 수 없으면 이 페이지를 연 동안만 기억한다
  }

  return {
    /** 둘러보기 안의 예시 링크를 눌렀다. 돌려준 값을 예시 결과의 방문 기록에 넣는다(pushState). */
    leave({ then = "", at = 0, top = 0 } = {}) {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      history.replaceState({ ...history.state, tour: id }, "");
      save({ id, then, at, top });
      return { fromTour: id };
    },
    /** 지금 방문 기록이 둘러보기를 보던 화면이고 그 둘러보기가 남아 있으면 그때의 상태. 아니면 null */
    restore: () => (kept && history.state?.tour === kept.id ? { then: kept.then, at: kept.at, top: kept.top } : null),
    /** 지금 예시 결과가 남아 있는 둘러보기에서 왔는지. 참이면 왼쪽 위 뒤로 가기가 그 둘러보기로 돌아간다. */
    canReturn: () => Boolean(kept && history.state?.fromTour === kept.id),
    /** 사용자가 둘러보기를 닫았다. 뒤로 가기로 되살리지 않는다. */
    forget: () => save(null),
  };
}
