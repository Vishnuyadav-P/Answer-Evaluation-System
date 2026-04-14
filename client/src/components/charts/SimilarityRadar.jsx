import { Radar } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  RadialLinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend,
} from 'chart.js';

ChartJS.register(RadialLinearScale, PointElement, LineElement, Filler, Tooltip, Legend);

export default function SimilarityRadar({ questionStats }) {
  const data = {
    labels: questionStats.map((q) => q.question),
    datasets: [
      {
        label: 'Semantic Similarity',
        data: questionStats.map((q) => Math.round(q.avgSimilarity * 100)),
        backgroundColor: 'rgba(59,130,246,0.15)',
        borderColor: '#3b82f6',
        pointBackgroundColor: '#3b82f6',
        borderWidth: 2,
      },
      {
        label: 'Keyword Coverage',
        data: questionStats.map((q) => Math.round(q.avgKeyword * 100)),
        backgroundColor: 'rgba(139,92,246,0.15)',
        borderColor: '#8b5cf6',
        pointBackgroundColor: '#8b5cf6',
        borderWidth: 2,
      },
      {
        label: 'Completeness',
        data: questionStats.map((q) => Math.round(q.avgCompleteness * 100)),
        backgroundColor: 'rgba(34,197,94,0.15)',
        borderColor: '#22c55e',
        pointBackgroundColor: '#22c55e',
        borderWidth: 2,
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    scales: {
      r: {
        beginAtZero: true,
        max: 100,
        ticks: { stepSize: 20, font: { size: 10 }, backdropColor: 'transparent' },
        grid: { color: '#e5e7eb' },
        pointLabels: { font: { size: 11 } },
      },
    },
    plugins: {
      legend: {
        position: 'bottom',
        labels: { font: { size: 11 }, usePointStyle: true, pointStyle: 'circle' },
      },
    },
  };

  return (
    <div style={{ height: 300 }}>
      <Radar data={data} options={options} />
    </div>
  );
}
