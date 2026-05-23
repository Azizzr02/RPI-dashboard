import React from 'react';
import { useBMSStore } from '../store/bmsStore';

const TelemetryCard: React.FC = () => {
  const { currentTelemetry, warningThreshold, criticalThreshold } = useBMSStore();

  if (!currentTelemetry) return <div className="card">No data</div>;

  const getTemperatureStatus = (temp: number) => {
    if (temp >= criticalThreshold) return 'critical';
    if (temp >= warningThreshold) return 'warning';
    return 'normal';
  };

  const status = getTemperatureStatus(currentTelemetry.temperature);

  return (
    <div className={`telemetry-card ${status}`}>
      <div className="card-item">
        <span className="label">Temperature</span>
        <span className="value">{currentTelemetry.temperature.toFixed(1)}°C</span>
        <span className="status-badge">{status.toUpperCase()}</span>
      </div>
      <div className="card-item">
        <span className="label">Health Status</span>
        <span className="value">{currentTelemetry.health_status}</span>
      </div>
      <div className="card-item">
        <span className="label">Temp Rate</span>
        <span className="value">{currentTelemetry.temp_rate.toFixed(2)}°C/s</span>
      </div>
      <div className="card-item">
        <span className="label">Cell Delta</span>
        <span className="value">{currentTelemetry.cell_delta.toFixed(2)}V</span>
      </div>
      <div className="card-item">
        <span className="label">Sensor Status</span>
        <span className="value">{currentTelemetry.sensor_status}</span>
      </div>
    </div>
  );
};

export default TelemetryCard;
