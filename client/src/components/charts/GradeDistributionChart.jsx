import { Bar } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Tooltip,
  Legend,
} from 'chart.js';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

const GRADE_COLORS = {
  S: '#9333ea',
  A: '#22c55e',
  B: '#3b82f6',
  C: '#eab308',
  D: '#f97316',
  E: '#ef4444',
  F: '#991b1b',
};

export default function GradeDistributionChart({ gradeDist }) {
  const grades = ['S', 'A', 'B', 'C', 'D', 'E', 'F'];

  const data = {
    labels: grades,
    datasets: [
      {
        label: 'Students',
        data: grades.map((g) => gradeDist[g] || 0),
        backgroundColor: grades.map((g) => GRADE_COLORS[g]),
        borderRadius: 6,
        barThickness: 36,
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (ctx) => `${ctx.raw} student(s)` } },
    },
    scales: {
      y: {
        beginAtZero: true,
        ticks: { stepSize: 1, font: { size: 11 } },
        grid: { color: '#f3f4f6' },
      },
      x: {
        ticks: { font: { size: 12, weight: 'bold' } },
        grid: { display: false },
      },
    },
  };

  return (
    <div style={{ height: 260 }}>
      <Bar data={data} options={options} />
    </div>
  );
}
