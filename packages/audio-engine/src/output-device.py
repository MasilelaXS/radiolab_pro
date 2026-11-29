"""Optional local PortAudio output. stdout is reserved for the startup protocol."""
import argparse
import json
import sys


def main():
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--list', action='store_true')
    group.add_argument('--device', type=int)
    args = parser.parse_args()
    import sounddevice as sd
    devices = sd.query_devices()
    hosts = sd.query_hostapis()
    if args.list:
        print(json.dumps([
            {'id': i, 'name': d['name'], 'hostApi': hosts[d['hostapi']]['name'],
             'channels': d['max_output_channels']}
            for i, d in enumerate(devices) if d['max_output_channels'] >= 2
        ]), flush=True)
        return
    if args.device < 0 or args.device >= len(devices) or devices[args.device]['max_output_channels'] < 2:
        raise ValueError('Invalid stereo output device')
    sd.check_output_settings(device=args.device, channels=2, dtype='int16', samplerate=48000)
    with sd.RawOutputStream(device=args.device, samplerate=48000, channels=2,
                            dtype='int16', blocksize=0, latency='high') as stream:
        print('READY', flush=True)
        underruns = 0
        while True:
            block = sys.stdin.buffer.read(3840)
            if not block:
                break
            if len(block) % 4:
                raise ValueError('Incomplete stereo PCM frame')
            if stream.write(block):
                underruns += 1
                if underruns == 1 or underruns % 100 == 0:
                    print('Output underruns: ' + str(underruns), file=sys.stderr, flush=True)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('Audio output: ' + str(error), file=sys.stderr, flush=True)
        sys.exit(1)
