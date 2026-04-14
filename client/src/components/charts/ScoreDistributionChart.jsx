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

export default function ScoreDistributionChart({ distribution }) {
  const data = {
    labels: ['Excellent (8-10)', 'Good (6-8)', 'Average (4-6)', 'Poor (0-4)'],
    datasets: [
      {
        label: 'Questions',
        data: [
          distribution.excellent || 0,
          distribution.good || 0,
          distribution.average || 0,
          distribution.poor || 0,
        ],
        backgroundColor: ['#22c55e', '#3b82f6', '#eab308', '#ef4444'],
        borderRadius: 6,
        barThickness: 40,
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (ctx) => `${ctx.raw} question(s)`,
        },
      },
    },
    scales: {
      y: {
        beginAtZero: true,
        ticks: { stepSize: 1, font: { size: 11 } },
        grid: { color: '#f3f4f6' },
      },
      x: {
        ticks: { font: { size: 11 } },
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
