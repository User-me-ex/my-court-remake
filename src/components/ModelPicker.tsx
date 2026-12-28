import React, { useEffect, useState } from 'react';
import { getModelState, subscribeModels } from '../services/modelsService';
import { CustomSelect } from './CustomSelect';

export { withDefaultModel, withFeatureModel } from '../services/modelPreferencesCore';

interface ModelPickerProps {
  mode: 'text' | 'live' | 'embedding';
  selectedValue: string;
  onSelect: (modelId: string) => void;
  label?: string;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
}

export const ModelPicker: React.FC<ModelPickerProps> = ({ mode, selectedValue, onSelect, label, ariaLabel, className, disabled }) => {
  const [modelState, setModelState] = useState(getModelState());
  useEffect(() => subscribeModels(setModelState), []);
  const options = (mode === 'embedding' ? modelState.embeddingModels : modelState.models)
    .filter((model) => (mode === 'live' ? model.capabilities.live : mode === 'embedding' ? Boolean(model.capabilities.embedding) : model.capabilities.text))
    .map((model) => ({ value: model.id, label: model.label }));

  return (
    <div className={`flex min-w-0 items-center gap-2 ${className || ''}`}>
      {label && <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</span>}
      <CustomSelect
        selectedValue={selectedValue}
        onSelect={onSelect}
        options={options}
        className="min-w-0 flex-1"
        disabled={disabled}
        compact
        ariaLabel={ariaLabel || label || 'Model'}
      />
    </div>
  );
};
