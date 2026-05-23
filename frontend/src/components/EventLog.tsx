import React from 'react';
import { useBMSStore } from '../store/bmsStore';

const EventLog: React.FC = () => {
  const { recentEvents } = useBMSStore();

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'critical':
        return '#ff4444';
      case 'error':
        return '#ff6b6b';
      case 'warning':
        return '#ffd43b';
      case 'info':
      default:
        return '#4dabf7';
    }
  };

  return (
    <div className="event-log">
      {recentEvents.length === 0 ? (
        <p className="no-data">No events</p>
      ) : (
        <div className="events-list">
          {recentEvents.map((event, index) => (
            <div
              key={index}
              className={`event-item ${event.severity}`}
              style={{ borderLeftColor: getSeverityColor(event.severity) }}
            >
              <div className="event-header">
                <span className="event-type">{event.event_type}</span>
                <span className="event-severity">{event.severity.toUpperCase()}</span>
                <span className="event-time">
                  {new Date(event.timestamp * 1000).toLocaleTimeString()}
                </span>
              </div>
              <div className="event-message">{event.message}</div>
              {event.data && (
                <div className="event-data">
                  <pre>{JSON.stringify(event.data, null, 2)}</pre>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default EventLog;
