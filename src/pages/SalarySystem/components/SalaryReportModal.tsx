import type { SalaryResult } from '../utils/salaryCalculations';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAppConfig } from '@/hooks/useAppConfig';

interface SalaryReportModalProps {
  data: SalaryResult[];
  startDate: Date;
  endDate: Date;
  onClose: () => void;
}

export default function SalaryReportModal({ data, startDate, endDate, onClose }: SalaryReportModalProps) {
  const { config } = useAppConfig();
  const orgName = config.org_name || 'หน่วยงานแพทย์ (Medic Services)';
  const sortedData = data.filter((item) => item.total_hours > 0 || item.total_minutes > 0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const hasPrintedRef = useRef(false);

  const formatDate = (date: Date) => {
    return date.toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  useEffect(() => {
    const originalTitle = document.title;

    const today = new Date();
    const d = today.getDate().toString().padStart(2, '0');
    const m = (today.getMonth() + 1).toString().padStart(2, '0');
    const y = today.getFullYear();
    document.title = `Payslip-${d}-${m}-${y}`;

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;

    const schedulePrint = () => {
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          if (!cancelled && !hasPrintedRef.current) {
            hasPrintedRef.current = true;
            window.print();
          }
        });
      });
    };

    const fontsReady = document.fonts?.ready ?? Promise.resolve();
    fontsReady.then(schedulePrint);

    const handleAfterPrint = () => {
      document.title = originalTitle;
      onCloseRef.current();
    };
    window.addEventListener('afterprint', handleAfterPrint);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      document.title = originalTitle;
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);

  const modalContent = (
    <div className="fixed inset-0 z-[-9999] opacity-0 pointer-events-none print:opacity-100 print:z-[9999] print:bg-white print:static print:inset-auto print:block">
      <style>
        {`
          @media print {
            html, body {
              background-color: white !important;
              height: auto !important;
              min-height: 0 !important;
            }
            #root {
              display: none !important;
            }
            .print-area, .print-area * {
              visibility: visible;
            }
            .print-color-exact {
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            @page { size: landscape; margin: 0; }
          }

          .report-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 2rem;
            font-size: 0.85rem;
          }

          .report-table th, .report-table td {
            border: 1px solid #e2e8f0;
            padding: 0.75rem 0.5rem;
            color: #334155;
          }

          .report-table th {
            background-color: #f8fafc;
            font-weight: 600;
            text-align: center;
            color: #475569;
          }
        `}
      </style>

      <div className="print-area print-color-exact w-full bg-white p-5" onClick={(e) => e.stopPropagation()}>
        <div className="text-slate-900">
          <div className="flex flex-col items-center justify-center mb-8">
            <img src="/logo.png" alt="Hospital Logo" className="w-20 h-20 object-contain mb-4" />
            <div className="text-center">
              <h1 className="text-2xl font-bold text-slate-800 mb-2">{orgName}</h1>
              <h2 className="text-lg font-medium text-slate-500 mb-2">รายงานสรุปการคำนวณเงินเดือน และสวัสดิการบุคลากร</h2>
              <p className="text-sm text-slate-400 mb-8">ประจำรอบวันที่: {formatDate(startDate)} - {formatDate(endDate)}</p>
            </div>
          </div>

          <table className="report-table tabular-nums">
            <thead>
              <tr>
                <th rowSpan={2} className="w-[18%]">ชื่อ-สกุล (IC)</th>
                <th rowSpan={2} className="w-[10%]">เวลาเข้าเวร</th>
                <th colSpan={2}>รายได้ (Income)</th>
                <th colSpan={6}>สวัสดิการ (Benefits)</th>
              </tr>
              <tr>
                <th className="w-[14%] whitespace-nowrap">เงิน IC</th>
                <th className="w-[12%] whitespace-nowrap">เงินพี่เลี้ยง</th>
                <th className="w-[6%]">กาชา IC</th>
                <th className="w-[7%]">หน่วยงาน</th>
                <th className="w-[6%]">Prem.</th>
                <th className="w-[7%]">Promo.</th>
                <th className="w-[10%] whitespace-nowrap">เงิน OC</th>
                <th className="w-[10%]">เหรียญ</th>
              </tr>
            </thead>
            <tbody>
              {sortedData.map((item) => (
                <tr key={item.discord_id}>
                  <td>
                    <div className="font-bold whitespace-nowrap">{item.ic_name}</div>
                    <div className="text-xs">{item.position_name}</div>
                  </td>
                  <td className="text-center whitespace-nowrap">
                    {item.total_hours} ชม.
                    <br />
                    <span className="text-xs">
                      ({Math.floor(item.total_minutes / 60)}h {Math.floor(item.total_minutes % 60)}m)
                    </span>
                  </td>
                  <td className="text-right whitespace-nowrap">{item.ic_salary > 0 ? item.ic_salary.toLocaleString() : '-'}</td>
                  <td className="text-right whitespace-nowrap">{item.mentor_money > 0 ? item.mentor_money.toLocaleString() : '-'}</td>
                  <td className="text-center">{item.gacha_ic > 0 ? item.gacha_ic : '-'}</td>
                  <td className="text-center">{item.agency_gacha > 0 ? item.agency_gacha : '-'}</td>
                  <td className="text-center">{item.gacha_premium > 0 ? item.gacha_premium : '-'}</td>
                  <td className="text-center">{item.gacha_promote > 0 ? item.gacha_promote : '-'}</td>
                  <td className="text-right whitespace-nowrap">{item.oc_money > 0 ? item.oc_money.toLocaleString() : '-'}</td>
                  <td className="text-center">{item.coins > 0 ? item.coins : '-'}</td>
                </tr>
              ))}

              <tr>
                <th colSpan={2} className="text-right">รวมทั้งสิ้น</th>
                <th className="text-right whitespace-nowrap">
                  {sortedData.reduce((acc, curr) => acc + curr.ic_salary, 0).toLocaleString()}
                </th>
                <th className="text-right whitespace-nowrap">
                  {sortedData.reduce((acc, curr) => acc + (curr.mentor_money || 0), 0).toLocaleString()}
                </th>
                <th className="text-center">{sortedData.reduce((acc, curr) => acc + curr.gacha_ic, 0)}</th>
                <th className="text-center">{sortedData.reduce((acc, curr) => acc + curr.agency_gacha, 0)}</th>
                <th className="text-center">{sortedData.reduce((acc, curr) => acc + curr.gacha_premium, 0)}</th>
                <th className="text-center">{sortedData.reduce((acc, curr) => acc + curr.gacha_promote, 0)}</th>
                <th className="text-right whitespace-nowrap">
                  {sortedData.reduce((acc, curr) => acc + curr.oc_money, 0).toLocaleString()}
                </th>
                <th className="text-center">{sortedData.reduce((acc, curr) => acc + curr.coins, 0)}</th>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
