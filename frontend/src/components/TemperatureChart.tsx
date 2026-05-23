import React from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { useBMSStore } from '../store/bmsStore';

const TemperatureChart: React.FC = () => {
  const { telemetryHistory, warningThreshold, criticalThreshold } = useBMSStore();

  // Transform data for chart
  const chartData = telemetryHistory.map((point) => ({
    time: new Date(point.timestamp * 1000).toLocaleTimeString(),
    temperature: point.temperature,
    warning: warningThreshold,
    critical: criticalThreshold,
  }));

  return (
    <div className="chart-container">
      {chartData.length === 0 ? (
        <p className="no-data">No data available</p>
      ) : (
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="time" />
            <YAxis />
            <Tooltip />
            <Legend />
            <Line
              type="monotone"
              dataKey="temperature"
              stroke="#ff6b6b"
              dot={false}
              name="Temperature (°C)"
            />
            <Line
              type="stepAfter"
              dataKey="warning"
              stroke="#ffd43b"
              name={`Warning (${warningThreshold}°C)`}
              strokeDasharray="5 5"
              dot={false}
              isAnimationActive={false}
            />
            <Line
              type="stepAfter"
              dataKey="critical"
              stroke="#ff6b6b"
              name={`Critical (${criticalThreshold}°C)`}
              strokeDasharray="5 5"
              dot={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  );
};

export default TemperatureChart;
