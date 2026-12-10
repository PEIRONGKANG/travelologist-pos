import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import type { AuditLog } from '../types';
import { useStaffNames } from '../session';
import { Empty } from '../ui/kit';
import { addDays, dayRange, fmtTime, today } from '../util';

const SENSITIVE = ['整单免单', '订单退款', '次卡退款', '折扣档位', '修改权限', '修改员工', '盘点', '数据恢复'];

export function AuditPage() {
  const names = useStaffNames();
  const [day, setDay] = useState(today());
  const [onlySensitive, setOnlySensitive] = useState(false);
  const logs = useLiveQuery(() => {
    const [a, b] = dayRange(day);
    return db.audit.where('at').between(a, b, true, false).reverse().toArray();
  }, [day], [] as AuditLog[]);
  const shown = onlySensitive ? logs.filter((l) => SENSITIVE.includes(l.action)) : logs;
  return (
    <div className="page">
      <div className="page-head">
        <h1>操作日志</h1>
        <div className="btn-row">
          <button className="ghost sm" onClick={() => setDay(addDays(day, -1))}>‹</button>
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button className="ghost sm" onClick={() => setDay(addDays(day, 1))}>›</button>
          <label className="check"><input type="checkbox" checked={onlySensitive} onChange={(e) => setOnlySensitive(e.target.checked)} /> 只看敏感操作</label>
        </div>
      </div>
      <div className="panel">
        <table className="tbl">
          <thead><tr><th>时间</th><th>操作人</th><th>操作</th><th>内容</th><th>授权人</th></tr></thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.id} className={SENSITIVE.includes(l.action) ? 'hl' : ''}>
                <td className="nowrap">{fmtTime(l.at)}</td><td>{names.get(l.staffId)}</td><td>{l.action}</td><td>{l.detail}</td>
                <td>{l.authorizerId && l.authorizerId !== l.staffId ? names.get(l.authorizerId) : l.authorizerId ? '本人' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <Empty>当天没有记录</Empty>}
        <p className="small muted">日志只能查看，不能修改或删除。</p>
      </div>
    </div>
  );
}
