/// 一件ごとに少し待つ仕事(ファイルを開くなど)を、最大8つに分けて並べて行う。
///
/// 結果は渡した順に並ぶ。少ない時は、分けずにその場で行う。
/// 途中で失敗した物があっても、全部を行ってから返す。
pub fn abreast<T: Sync, R: Send>(items: &[T], work: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let each = items.len().div_ceil(8).max(16);
    if items.len() <= each {
        return items.iter().map(work).collect();
    }
    let work = &work;
    std::thread::scope(|scope| {
        let jobs: Vec<_> = items
            .chunks(each)
            .map(|part| scope.spawn(move || part.iter().map(work).collect::<Vec<_>>()))
            .collect();
        jobs.into_iter()
            .flat_map(|job| job.join().unwrap_or_else(|e| std::panic::resume_unwind(e)))
            .collect()
    })
}

#[test]
fn keeps_order_and_visits_once() {
    use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
    for len in [0, 1, 16, 17, 128, 1003] {
        let items: Vec<usize> = (0..len).collect();
        let visits = AtomicUsize::new(0);
        let out = abreast(&items, |i| {
            visits.fetch_add(1, Relaxed);
            i * 2
        });
        assert_eq!(out, items.iter().map(|i| i * 2).collect::<Vec<_>>());
        assert_eq!(visits.into_inner(), len);
    }
}
