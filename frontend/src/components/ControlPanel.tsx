import React, { useState } from 'react';
import { commandsApi } from '../services/api';
import { useBMSStore } from '../store/bmsStore';

const ControlPanel: React.FC = () => {
  const { warningThreshold, criticalThreshold, setThresholds } = useBMSStore();
  const [loading, setLoading] = useState(false);
  const [warning, setWarning] = useState(warningThreshold.toString());
  const [critical, setCritical] = useState(criticalThreshold.toString());
  const [feedbackMessage, setFeedbackMessage] = useState('');

  const showFeedback = (message: string) => {
    setFeedbackMessage(message);
    setTimeout(() => setFeedbackMessage(''), 3000);
  };

  const handleReset = async () => {
    setLoading(true);
    try {
      await commandsApi.reset();
      showFeedback('✓ Reset command sent');
    } catch (error) {
      showFeedback('✗ Failed to send reset');
    } finally {
      setLoading(false);
    }
  };

  const handleFaultInject = async () => {
    setLoading(true);
    try {
      await commandsApi.injectFault();
      showFeedback('✓ Fault injection command sent');
    } catch (error) {
      showFeedback('✗ Failed to inject fault');
    } finally {
      setLoading(false);
    }
  };

  const handleSetThresholds = async () => {
    setLoading(true);
    try {
      const w = parseFloat(warning);
      const c = parseFloat(critical);
      if (w >= c) {
        showFeedback('✗ Warning must be less than critical');
        setLoading(false);
        return;
      }
      await commandsApi.setThresholds(w, c);
      setThresholds(w, c);
      showFeedback('✓ Thresholds updated');
    } catch (error) {
      showFeedback('✗ Failed to set thresholds');
    } finally {
      setLoading(false);
    }
  };

  const handleSleep = async () => {
    setLoading(true);
    try {
      await commandsApi.sleep();
      showFeedback('✓ Sleep command sent');
    } catch (error) {
      showFeedback('✗ Failed to send sleep command');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="control-panel">
      {feedbackMessage && <div className="feedback-message">{feedbackMessage}</div>}

      <div className="command-buttons">
        <button onClick={handleReset} disabled={loading} className="btn btn-primary">
          Reset System
        </button>
        <button onClick={handleFaultInject} disabled={loading} className="btn btn-warning">
          Inject Fault
        </button>
        <button onClick={handleSleep} disabled={loading} className="btn btn-secondary">
          Sleep
        </button>
      </div>

      <div className="threshold-controls">
        <h3>Temperature Thresholds</h3>
        <div className="input-group">
          <label>
            Warning (°C):
            <input
              type="number"
              value={warning}
              onChange={(e) => setWarning(e.target.value)}
              disabled={loading}
              min="0"
              max="100"
              step="0.1"
            />
          </label>
        </div>
        <div className="input-group">
          <label>
            Critical (°C):
            <input
              type="number"
              value={critical}
              onChange={(e) => setCritical(e.target.value)}
              disabled={loading}
              min="0"
              max="100"
              step="0.1"
            />
          </label>
        </div>
        <button onClick={handleSetThresholds} disabled={loading} className="btn btn-success">
          Update Thresholds
        </button>
      </div>
    </div>
  );
};

export default ControlPanel;
