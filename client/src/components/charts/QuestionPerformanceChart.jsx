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

export default function QuestionPerformanceChart({ questionStats }) {
  const maxMarks = questionStats[0]?.maxMarks || 10;

  const data = {
    labels: questionStats.map((q) => q.question),
    datasets: [
      {
        label: `Avg Score (/${maxMarks})`,
        data: questionStats.map((q) => Math.round(q.avgScore * 100) / 100),
        backgroundColor: '#3b82f6',
        borderRadius: 4,
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top',
        labels: { font: { size: 11 }, usePointStyle: true, pointStyle: 'rectRounded' },
      },
      tooltip: {
        callbacks: {
          label: (ctx) => `${ctx.raw} / ${maxMarks}`,
        },
      },
    },
    scales: {
      y: {
        beginAtZero: true,
        max: maxMarks,
        ticks: { font: { size: 11 } },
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
