import { useEffect } from 'react';
import { Empty, Link, Row, VinField } from '../components';
import type { HistoryItem } from '../types';

/** The start: the VIN field. On a phone the recent searches follow it; on a computer they are in the rail. */
export function Home({ narrow, recent }: { narrow: boolean; recent: HistoryItem[] | null }) {
  useEffect(() => {
    document.title = 'ექსპერტიზა';
  }, []);
  if (!narrow) {
    return (
      <div className="a-c a-home">
        <div className="a-col" style={{ maxWidth: 720 }}>
          <h1 className="a-h1">შეიყვანეთ VIN კოდი</h1>
          <VinField big />
        </div>
      </div>
    );
  }
  return (
    <div className="a-c a-home">
      <h1 className="a-h1">შეიყვანეთ VIN კოდი</h1>
      <VinField big narrow />
      {recent !== null && (
        recent.length === 0 ? (
          <>
            <div className="a-lh"><b>ბოლო შემოწმებები</b></div>
            <Empty icon="inbox" title="ჯერ არცერთი მანქანა არ შეგიმოწმებიათ" text="შემოწმებული მანქანები აქ გამოჩნდება." />
          </>
        ) : (
          <>
            <div className="a-lh"><b>ბოლო შემოწმებები</b><Link to="/history">ყველა</Link></div>
            <div className="l-list">{recent.slice(0, 7).map((h) => <Row key={h.id} h={h} />)}</div>
          </>
        )
      )}
    </div>
  );
}
