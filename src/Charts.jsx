import { Chart as ChartJS, ArcElement, BarElement, CategoryScale, LinearScale, Tooltip, Legend } from 'chart.js';
import { Doughnut, Bar } from 'react-chartjs-2';
import { PBC_STATUSES, SEVERITIES } from './logic.js';

// هذا الملف يحمل كسولا (React.lazy) حتى لا يدخل Chart.js في الحزمة الاولى.
ChartJS.register(ArcElement, BarElement, CategoryScale, LinearScale, Tooltip, Legend);
ChartJS.defaults.font.family = "'Tajawal', system-ui, sans-serif";

const COLORS = ['#123f48', '#17505a', '#1f7a8c', '#38a3a5', '#57cc99', '#e76f51'];

export default function Charts({ pbc, findings }) {
  const pbcCounts = PBC_STATUSES.map((s) => pbc.filter((x) => x.status === s).length);
  const sevCounts = SEVERITIES.map((s) => findings.filter((f) => f.status !== 'مغلق' && f.severity === s).length);
  return (
    <div className="charts">
      <div className="card chart-card">
        <h3>طلبات الادلة حسب الحالة</h3>
        {pbc.length ? (
          <Doughnut data={{ labels: PBC_STATUSES, datasets: [{ data: pbcCounts, backgroundColor: COLORS, borderWidth: 2, borderColor: '#fff' }] }}
            options={{ plugins: { legend: { position: 'bottom', rtl: true } }, maintainAspectRatio: false }} />
        ) : <p className="muted">لا توجد طلبات بعد. اضف طلبا او حمل البيانات التوضيحية من تبويب البيانات.</p>}
      </div>
      <div className="card chart-card">
        <h3>الملاحظات المفتوحة حسب الاهمية</h3>
        {findings.length ? (
          <Bar data={{ labels: SEVERITIES, datasets: [{ label: 'ملاحظة مفتوحة', data: sevCounts, backgroundColor: ['#57cc99', '#e9c46a', '#e76f51'], borderRadius: 8 }] }}
            options={{ plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } }, maintainAspectRatio: false }} />
        ) : <p className="muted">لا توجد ملاحظات بعد.</p>}
      </div>
    </div>
  );
}
